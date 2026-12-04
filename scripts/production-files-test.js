process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");

const orderOwnerId = "00000000-0000-4000-8000-000000000001";
const otherCustomerId = "00000000-0000-4000-8000-000000000002";
const productionFile = {
  id: "00000000-0000-4000-8000-000000000003",
  order_id: "00000000-0000-4000-8000-000000000004",
  order_user_id: orderOwnerId,
  status: "ready",
  storage_provider: "local",
  storage_path: "order/file.pdf",
  file_name: "print-file.pdf",
  file_type: "pdf",
};

database.query = async (sql) => {
  assert.match(sql, /FROM production_files pf/);
  return { rows: [{ ...productionFile }] };
};
storage.readStoredFile = async () => Buffer.from("private production content");

const service = require("../src/modules/production-files/production-files.service");

async function main() {
  const owned = await service.getDownload(productionFile.id, orderOwnerId, "customer");
  assert.equal(owned.file.id, productionFile.id);
  assert.equal(owned.buffer.toString(), "private production content");

  await assert.rejects(
    () => service.getDownload(productionFile.id, otherCustomerId, "customer"),
    /cannot download/
  );

  productionFile.status = "flagged";
  await assert.rejects(
    () => service.getDownload(productionFile.id, orderOwnerId, "customer"),
    /not available for customer download/
  );

  const adminDownload = await service.getDownload(productionFile.id, otherCustomerId, "admin");
  assert.equal(adminDownload.file.status, "flagged");
  console.log("Production file tests passed: owner access, cross-customer denial, and flagged-file restrictions.");
}

main().catch((error) => {
  console.error("Production file tests failed:", error);
  process.exitCode = 1;
});
