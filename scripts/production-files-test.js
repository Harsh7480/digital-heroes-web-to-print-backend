process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");
const { internalOnly } = require("../src/middlewares/role.middleware");
const { signAccessToken } = require("../src/utils/jwt");

const orderOwnerId = "00000000-0000-4000-8000-000000000001";
const otherCustomerId = "00000000-0000-4000-8000-000000000002";
const adminId = "00000000-0000-4000-8000-000000000008";
const orderId = "00000000-0000-4000-8000-000000000004";
const productionFile = {
  id: "00000000-0000-4000-8000-000000000003",
  order_id: orderId,
  order_user_id: orderOwnerId,
  status: "ready",
  storage_provider: "local",
  storage_path: "order/file.pdf",
  file_name: "print-file.pdf",
  file_type: "pdf",
  size_bytes: 100,
  created_at: "2026-01-01T00:00:00.000Z",
};
const artworkUploadId = "00000000-0000-4000-8000-000000000005";
const proofUploadId = "00000000-0000-4000-8000-000000000006";

const uploads = {
  [artworkUploadId]: {
    id: artworkUploadId,
    user_id: orderOwnerId,
    kind: "artwork",
    original_name: "customer-artwork.png",
    file_name: "customer-artwork.png",
    mime_type: "image/png",
    size_bytes: 20,
    storage_provider: "local",
    storage_path: `${orderOwnerId}/artwork/customer-artwork.png`,
  },
  [proofUploadId]: {
    id: proofUploadId,
    user_id: orderOwnerId,
    kind: "proof",
    original_name: "customer-proof.pdf",
    file_name: "customer-proof.pdf",
    mime_type: "application/pdf",
    size_bytes: 30,
    storage_provider: "local",
    storage_path: `${orderOwnerId}/proof/customer-proof.pdf`,
  },
};

const proofRow = {
  id: "00000000-0000-4000-8000-000000000007",
  order_id: orderId,
  user_id: orderOwnerId,
  file_upload_id: proofUploadId,
  version: 1,
  status: "awaiting_approval",
  file_name: "customer-proof.pdf",
  file_url: `/uploads/${proofUploadId}/download`,
  file_mime_type: "application/pdf",
  file_size_bytes: 30,
};
const users = {
  [orderOwnerId]: {
    id: orderOwnerId,
    email: "customer@example.test",
    name: "Test Customer",
    role: "customer",
    status: "active",
  },
  [otherCustomerId]: {
    id: otherCustomerId,
    email: "other-customer@example.test",
    name: "Other Customer",
    role: "customer",
    status: "active",
  },
  [adminId]: {
    id: adminId,
    email: "admin@example.test",
    name: "Test Admin",
    role: "admin",
    status: "active",
  },
};

database.query = async (sql, params = []) => {
  if (/FROM users WHERE id = \$1/.test(sql)) {
    const user = users[params[0]];
    return { rows: user ? [{ ...user }] : [] };
  }
  if (/FROM orders o/.test(sql)) {
    return { rows: [{ id: orderId, user_id: orderOwnerId }] };
  }
  if (/FROM orders WHERE id = \$1/.test(sql)) {
    return { rows: [{ id: orderId, user_id: orderOwnerId }] };
  }
  if (/SELECT file_type, status, COUNT\(\*\)::int AS count/.test(sql)) {
    return { rows: [{ file_type: "pdf", status: "ready", count: 1 }] };
  }
  if (/FROM production_files pf/.test(sql)) {
    return { rows: [{ ...productionFile }] };
  }
  if (/FROM proofs pr/.test(sql)) {
    return { rows: [{ ...proofRow }] };
  }
  if (/FROM uploads WHERE id = \$1/.test(sql)) {
    const upload = uploads[params[0]];
    return { rows: upload ? [{ ...upload }] : [] };
  }
  throw new Error(`Unexpected database query in production-file test: ${sql}`);
};

storage.readStoredFile = async () => Buffer.from("private production content");
storage.getAbsolutePath = ({ category, storagePath }) => `${category}/${storagePath}`;

const productionFiles = require("../src/modules/production-files/production-files.service");
const productionFilesRoutes = require("../src/modules/production-files/production-files.routes");
const uploadService = require("../src/modules/uploads/uploads.service");
const uploadRoutes = require("../src/modules/uploads/uploads.routes");
const proofService = require("../src/modules/proofs/proofs.service");
const proofRoutes = require("../src/modules/proofs/proofs.routes");

function routeHasMiddleware(router, routePath, middleware) {
  const layer = router.stack.find((entry) => entry.route?.path === routePath);
  assert.ok(layer, `Expected route ${routePath} to be registered`);
  return layer.route.stack.some((entry) => entry.handle === middleware);
}

async function main() {
  const guardedProductionRoutes = [
    ["/order/:orderId/status"],
    ["/order/:orderId"],
    ["/:fileId/download"],
    ["/generate/:orderId"],
  ];
  for (const [routePath] of guardedProductionRoutes) {
    assert.equal(
      routeHasMiddleware(productionFilesRoutes, routePath, internalOnly),
      true,
      `${routePath} must be restricted to internal users`
    );
  }

  await assert.rejects(
    () => productionFiles.listFiles(orderId, {}, orderOwnerId, "customer"),
    (error) => error.statusCode === 403
  );
  await assert.rejects(
    () => productionFiles.getGenerationStatus(orderId, orderOwnerId, "customer"),
    (error) => error.statusCode === 403
  );
  await assert.rejects(
    () => productionFiles.getDownload(productionFile.id, orderOwnerId, "customer"),
    (error) => error.statusCode === 403
  );
  await assert.rejects(
    () => productionFiles.getDownload(productionFile.id, otherCustomerId, "customer"),
    (error) => error.statusCode === 403
  );

  const adminFiles = await productionFiles.listFiles(orderId, {}, otherCustomerId, "admin");
  assert.equal(adminFiles.length, 1);
  assert.equal(adminFiles[0].downloadUrl.includes("production-files/"), true);
  assert.equal(adminFiles[0].downloadUrl.includes(productionFile.storage_path), false);

  const adminStatus = await productionFiles.getGenerationStatus(orderId, otherCustomerId, "admin");
  assert.equal(adminStatus.ready, 1);

  const adminDownload = await productionFiles.getDownload(productionFile.id, otherCustomerId, "admin");
  assert.equal(adminDownload.file.id, productionFile.id);
  assert.equal(adminDownload.buffer.toString(), "private production content");

  productionFile.status = "flagged";
  const flaggedAdminDownload = await productionFiles.getDownload(productionFile.id, otherCustomerId, "admin");
  assert.equal(flaggedAdminDownload.file.status, "flagged");

  assert.equal(routeHasMiddleware(uploadRoutes, "/:id/download", internalOnly), false);
  assert.equal(routeHasMiddleware(proofRoutes, "/order/:orderId", internalOnly), false);
  const proofList = await proofService.listByOrder(orderId, orderOwnerId, "customer");
  assert.equal(proofList[0].file.id, proofUploadId);

  const customerArtwork = await uploadService.getDownload(artworkUploadId, orderOwnerId, "customer");
  assert.equal(customerArtwork.upload.kind, "artwork");
  assert.equal(customerArtwork.absolutePath, `uploads/${orderOwnerId}/artwork/customer-artwork.png`);
  const customerProof = await uploadService.getDownload(proofUploadId, orderOwnerId, "customer");
  assert.equal(customerProof.upload.kind, "proof");
  assert.equal(customerProof.absolutePath, `uploads/${orderOwnerId}/proof/customer-proof.pdf`);

  productionFile.status = "ready";
  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1/production-files`;
    const customerToken = signAccessToken(users[orderOwnerId]);
    const otherCustomerToken = signAccessToken(users[otherCustomerId]);
    const adminToken = signAccessToken(users[adminId]);
    const request = (path, token) =>
      fetch(`${baseUrl}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

    assert.equal((await request(`/order/${orderId}`)).status, 401);
    assert.equal((await request(`/${productionFile.id}/download`)).status, 401);
    for (const token of [customerToken, otherCustomerToken]) {
      assert.equal((await request(`/order/${orderId}`, token)).status, 403);
      assert.equal((await request(`/order/${orderId}/status`, token)).status, 403);
      assert.equal((await request(`/${productionFile.id}/download`, token)).status, 403);
    }

    assert.equal((await request(`/order/${orderId}`, adminToken)).status, 200);
    assert.equal((await request(`/order/${orderId}/status`, adminToken)).status, 200);
    const adminResponse = await request(`/${productionFile.id}/download`, adminToken);
    assert.equal(adminResponse.status, 200);
    assert.equal(await adminResponse.text(), "private production content");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  console.log(
    "Production-file tests passed: customer denial, auth status codes, internal access, and proof/artwork access."
  );
}

main().catch((error) => {
  console.error("Production file tests failed:", error);
  process.exitCode = 1;
});
