process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const http = require("node:http");

const CUSTOMER_A = "00000000-0000-4000-8000-000000000101";
const CUSTOMER_B = "00000000-0000-4000-8000-000000000102";
const ADMIN_ID = "00000000-0000-4000-8000-000000000103";
const STAFF_ID = "00000000-0000-4000-8000-000000000104";
const DESIGN_A = "00000000-0000-4000-8000-000000000201";
const DESIGN_B = "00000000-0000-4000-8000-000000000202";
const ORDER_A = "00000000-0000-4000-8000-000000000301";
const ORDER_B = "00000000-0000-4000-8000-000000000302";
const ITEM_ID = "00000000-0000-4000-8000-000000000303";
const UPLOAD_A = "00000000-0000-4000-8000-000000000401";
const UPLOAD_B = "00000000-0000-4000-8000-000000000402";
const MISASSOCIATED_UPLOAD = "00000000-0000-4000-8000-000000000403";
const TRAVERSAL_UPLOAD = "00000000-0000-4000-8000-000000000404";
const GENERATED_UPLOAD = "00000000-0000-4000-8000-000000000405";
const DELETABLE_UPLOAD = "00000000-0000-4000-8000-000000000406";
const PROOF_A = "00000000-0000-4000-8000-000000000501";
const PROOF_B = "00000000-0000-4000-8000-000000000502";
const MISASSOCIATED_PROOF = "00000000-0000-4000-8000-000000000503";
const PDF_BYTES = Buffer.from("%PDF-1.4\n% isolated upload test\n%%EOF");

function user(id, role) {
  return {
    id,
    email: `${role}@example.test`,
    name: `Test ${role}`,
    company: null,
    phone: null,
    role,
    status: "active",
    avatar_color: "#000000",
    email_verified: true,
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
  };
}

const users = {
  [CUSTOMER_A]: user(CUSTOMER_A, "customer"),
  [CUSTOMER_B]: user(CUSTOMER_B, "customer"),
  [ADMIN_ID]: user(ADMIN_ID, "admin"),
  [STAFF_ID]: user(STAFF_ID, "staff"),
};

function makeUpload(id, userId, overrides = {}) {
  const kind = overrides.kind || "artwork";
  const folder = kind === "variable_data" ? "variable-data" : kind;
  const fileName = overrides.file_name || `${id.slice(-4)}.pdf`;
  const provider = overrides.storage_provider || "supabase";
  const relativePath = `${userId}/${folder}/${fileName}`;
  return {
    id,
    user_id: userId,
    design_id: null,
    kind,
    original_name: `${fileName}`,
    file_name: fileName,
    mime_type: "application/pdf",
    size_bytes: PDF_BYTES.length,
    storage_provider: provider,
    storage_path: provider === "supabase" ? `uploads/${relativePath}` : relativePath,
    checksum: "test-checksum",
    metadata: {},
    review_status: "uploaded",
    review_notes: null,
    reviewed_by: null,
    reviewed_at: null,
    deleted_at: null,
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

const uploadRows = new Map([
  [UPLOAD_A, makeUpload(UPLOAD_A, CUSTOMER_A)],
  [UPLOAD_B, makeUpload(UPLOAD_B, CUSTOMER_B)],
  [
    MISASSOCIATED_UPLOAD,
    makeUpload(MISASSOCIATED_UPLOAD, CUSTOMER_A, { design_id: DESIGN_B }),
  ],
  [
    TRAVERSAL_UPLOAD,
    makeUpload(TRAVERSAL_UPLOAD, CUSTOMER_A, {
      storage_provider: "local",
      storage_path: `${CUSTOMER_A}/artwork/../../private.pdf`,
    }),
  ],
  [DELETABLE_UPLOAD, makeUpload(DELETABLE_UPLOAD, CUSTOMER_A)],
]);

const designs = new Map([
  [DESIGN_A, { id: DESIGN_A, user_id: CUSTOMER_A, deleted_at: null }],
  [DESIGN_B, { id: DESIGN_B, user_id: CUSTOMER_B, deleted_at: null }],
]);

const orders = new Map([
  [ORDER_A, { id: ORDER_A, user_id: CUSTOMER_A, status: "pending_payment" }],
  [ORDER_B, { id: ORDER_B, user_id: CUSTOMER_B, status: "pending_payment" }],
]);

const proofs = new Map([
  [
    PROOF_A,
    {
      id: PROOF_A,
      order_id: ORDER_A,
      user_id: CUSTOMER_A,
      file_upload_id: UPLOAD_A,
      design_id: null,
      order_item_id: ITEM_ID,
      version: 1,
      status: "awaiting_approval",
      submitted_by: CUSTOMER_A,
    },
  ],
  [
    PROOF_B,
    {
      id: PROOF_B,
      order_id: ORDER_B,
      user_id: CUSTOMER_B,
      file_upload_id: UPLOAD_B,
      design_id: null,
      order_item_id: ITEM_ID,
      version: 1,
      status: "awaiting_approval",
      submitted_by: CUSTOMER_B,
    },
  ],
  [
    MISASSOCIATED_PROOF,
    {
      id: MISASSOCIATED_PROOF,
      order_id: ORDER_B,
      user_id: CUSTOMER_A,
      file_upload_id: UPLOAD_A,
      design_id: null,
      order_item_id: ITEM_ID,
      version: 2,
      status: "awaiting_approval",
      submitted_by: CUSTOMER_A,
    },
  ],
]);

const orderItemUpdates = [];
const storageCalls = { save: 0, signedUrl: 0, absolutePath: 0, delete: 0 };
const databaseCalls = [];
let savedUploadId = null;
let reviewNotifications = 0;

function request(server, method, pathUrl, { token, headers = {}, body } = {}) {
  const { port } = server.address();
  const requestHeaders = { ...headers };
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body && !requestHeaders["Content-Length"]) {
    requestHeaders["Content-Length"] = Buffer.byteLength(body);
  }

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: pathUrl, method, headers: requestHeaders },
      (res) => {
        let responseBody = "";
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, headers: res.headers, body: responseBody });
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error(`Request timed out: ${method} ${pathUrl}`)));
    if (body) req.write(body);
    req.end();
  });
}

function multipartBody(fields = {}) {
  const boundary = "upload-owner-test-boundary";
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="customer-artwork.pdf"\r\nContent-Type: application/pdf\r\n\r\n`
    ),
    PDF_BYTES,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  );
  return {
    boundary,
    body: Buffer.concat(chunks),
  };
}

function uploadRowForListing(upload) {
  return {
    ...upload,
    customer_name: users[upload.user_id]?.name || "Test customer",
    customer_email: users[upload.user_id]?.email || "customer@example.test",
    order_numbers: [],
  };
}

function proofRowForResponse(proof) {
  const upload = uploadRows.get(proof.file_upload_id);
  return {
    ...proof,
    file_name: upload?.original_name,
    file_url: upload?.url || `/api/v1/uploads/${proof.file_upload_id}/download`,
    file_mime_type: upload?.mime_type,
    file_size_bytes: upload?.size_bytes,
  };
}

async function main() {
  const env = require("../src/config/env");
  const database = require("../src/config/database");
  const storage = require("../src/services/storage.service");
  const notifications = require("../src/services/notification.service");
  const audit = require("../src/services/audit.service");
  const { signAccessToken } = require("../src/utils/jwt");

  const originalEnv = {
    nodeEnv: env.nodeEnv,
    isProduction: env.isProduction,
    jwtAccessSecret: env.jwtAccessSecret,
  };
  const original = {
    query: database.query,
    withTransaction: database.withTransaction,
    saveBuffer: storage.saveBuffer,
    createDownloadUrl: storage.createDownloadUrl,
    getAbsolutePath: storage.getAbsolutePath,
    deleteStoredFile: storage.deleteStoredFile,
    createNotification: notifications.createNotification,
    logAudit: audit.logAudit,
  };
  const authPath = require.resolve("../src/middlewares/auth.middleware");
  const appPath = require.resolve("../src/app");
  const uploadServicePath = require.resolve("../src/modules/uploads/uploads.service");
  const ordersServicePath = require.resolve("../src/modules/orders/orders.service");
  const originalCache = {
    auth: require.cache[authPath],
    app: require.cache[appPath],
    uploads: require.cache[uploadServicePath],
    orders: require.cache[ordersServicePath],
  };
  let server;

  try {
    env.nodeEnv = "test";
    env.isProduction = false;
    env.jwtAccessSecret = "upload-ownership-http-test-only";

    database.query = async (sql, params = []) => {
      const statement = String(sql);
      const normalized = statement.toLowerCase().replace(/\s+/g, " ").trim();
      databaseCalls.push({ sql: statement, params });

      if (normalized.includes("from users where id = $1")) {
        const foundUser = users[params[0]];
        return { rows: foundUser ? [{ ...foundUser }] : [] };
      }
      if (normalized.startsWith("select id from designs")) {
        const design = designs.get(params[0]);
        return {
          rows: design && design.user_id === params[1] && !design.deleted_at ? [{ id: design.id }] : [],
        };
      }
      if (normalized.startsWith("insert into uploads")) {
        const row = {
          id: GENERATED_UPLOAD,
          user_id: params[0],
          design_id: params[1],
          kind: params[2],
          original_name: params[3],
          file_name: params[4],
          mime_type: params[5],
          size_bytes: params[6],
          storage_provider: params[7],
          storage_path: params[8],
          checksum: params[9],
          metadata: params[10],
          review_status: "uploaded",
          deleted_at: null,
          created_at: new Date("2026-01-02T00:00:00.000Z"),
        };
        savedUploadId = row.id;
        uploadRows.set(row.id, row);
        return { rows: [{ ...row }] };
      }
      if (normalized.startsWith("update uploads set url")) {
        const row = uploadRows.get(params[1]);
        if (row) row.url = params[0];
        return { rows: [] };
      }
      if (normalized.startsWith("select * from uploads where id = $1")) {
        const row = uploadRows.get(params[0]);
        const ownerMatches = !normalized.includes("user_id = $2") || row?.user_id === params[1];
        return { rows: row && !row.deleted_at && ownerMatches ? [{ ...row }] : [] };
      }
      if (normalized.includes("from proofs pr join uploads u") && normalized.includes("where pr.id = $1")) {
        const proof = proofs.get(params[0]);
        const upload = proof && uploadRows.get(proof.file_upload_id);
        const order = proof && orders.get(proof.order_id);
        const hasOwnerScope = normalized.includes("pr.user_id = $2");
        const ownerMatches =
          !hasOwnerScope ||
          (proof?.user_id === params[1] &&
            upload?.user_id === params[1] &&
            order?.user_id === params[1] &&
            (!proof.design_id || designs.get(proof.design_id)?.user_id === params[1]));
        return {
          rows:
            proof && upload && !upload.deleted_at && order && ownerMatches
              ? [proofRowForResponse(proof)]
              : [],
        };
      }
      if (normalized.startsWith("select count(*)::int as total from uploads u")) {
        return { rows: [{ total: filterUploads(statement, params).length }] };
      }
      if (normalized.includes("from uploads u join users c")) {
        if (normalized.includes("where u.id = $1")) {
          const row = uploadRows.get(params[0]);
          return {
            rows: row && !row.deleted_at ? [uploadRowForListing(row)] : [],
          };
        }
        return { rows: filterUploads(statement, params).map(uploadRowForListing) };
      }
      if (normalized.startsWith("select") && normalized.includes("as proofs")) {
        return { rows: [{ proofs: 0, order_items: 0, variable_jobs: 0, product_images: 0 }] };
      }
      if (normalized.startsWith("update uploads set deleted_at")) {
        const row = uploadRows.get(params[0]);
        if (row) row.deleted_at = new Date();
        return { rows: [] };
      }
      if (normalized.startsWith("update uploads set review_status")) {
        const row = uploadRows.get(params[0]);
        if (!row || row.kind !== "artwork" || row.deleted_at) return { rows: [] };
        row.review_status = params[1];
        row.review_notes = params[2];
        row.reviewed_by = params[3];
        row.reviewed_at = new Date("2026-01-03T00:00:00.000Z");
        return { rows: [{ ...row }] };
      }
      if (normalized.startsWith("select a.id, a.metadata")) {
        return { rows: [] };
      }
      throw new Error(`Unexpected database query in upload HTTP test: ${statement}`);
    };

    database.withTransaction = async (callback) => {
      const client = {
        async query(sql, params = []) {
          const normalized = String(sql).toLowerCase().replace(/\s+/g, " ").trim();
          if (normalized.startsWith("select id from designs")) {
            const design = designs.get(params[0]);
            return {
              rows: design &&
                (normalized.includes("user_id = $2") ? design.user_id === params[1] : true) &&
                !design.deleted_at
                ? [{ id: design.id }]
                : [],
            };
          }
          if (normalized.startsWith("select id, user_id, status from orders")) {
            const order = orders.get(params[0]);
            return { rows: order ? [{ ...order }] : [] };
          }
          if (normalized.startsWith("select id from order_items")) {
            return params[0] === ITEM_ID && [ORDER_A, ORDER_B].includes(params[1])
              ? { rows: [{ id: ITEM_ID }] }
              : { rows: [] };
          }
          if (normalized.startsWith("select id, user_id, kind, review_status from uploads")) {
            const upload = uploadRows.get(params[0]);
            return upload &&
              upload.user_id === params[1] &&
              !upload.deleted_at
              ? {
                  rows: [{
                    id: upload.id,
                    user_id: upload.user_id,
                    kind: upload.kind,
                    review_status: upload.review_status,
                  }],
                }
              : { rows: [] };
          }
          if (normalized.startsWith("select id, kind, review_status from uploads")) {
            const upload = uploadRows.get(params[0]);
            return upload && upload.user_id === params[1] && !upload.deleted_at
              ? { rows: [{ id: upload.id, kind: upload.kind, review_status: upload.review_status }] }
              : { rows: [] };
          }
          if (normalized.startsWith("select pr.* from proofs pr")) {
            const proof = proofs.get(params[0]);
            const upload = proof && uploadRows.get(proof.file_upload_id);
            const order = proof && orders.get(proof.order_id);
            const ownerMatches =
              normalized.includes("pr.user_id = $2") &&
              proof?.user_id === params[1] &&
              upload?.user_id === params[1] &&
              order?.user_id === params[1] &&
              (!proof.design_id || designs.get(proof.design_id)?.user_id === params[1]);
            return { rows: proof && upload && !upload.deleted_at && ownerMatches ? [{ ...proof }] : [] };
          }
          if (normalized.startsWith("update order_items")) {
            orderItemUpdates.push({ itemId: params[0], orderId: params[1], uploadId: params[2] });
            return {
              rows: [{ id: params[0], order_id: params[1], upload_id: params[2] }],
            };
          }
          throw new Error(`Unexpected transaction query in upload HTTP test: ${sql}`);
        },
      };
      return callback(client);
    };

    storage.saveBuffer = async ({ folder, fileName, buffer }) => {
      storageCalls.save += 1;
      return {
        provider: "supabase",
        storagePath: `uploads/${folder}/${fileName}`,
        sizeBytes: buffer.length,
      };
    };
    storage.createDownloadUrl = async ({ storagePath }) => {
      storageCalls.signedUrl += 1;
      return `https://storage.example.test/signed/${encodeURIComponent(storagePath)}`;
    };
    storage.getAbsolutePath = () => {
      storageCalls.absolutePath += 1;
      return "C:\\isolated-upload-test\\never-read.pdf";
    };
    storage.deleteStoredFile = async () => {
      storageCalls.delete += 1;
    };
    notifications.createNotification = async () => {
      reviewNotifications += 1;
    };
    audit.logAudit = async () => {};

    delete require.cache[authPath];
    delete require.cache[appPath];
    delete require.cache[uploadServicePath];
    delete require.cache[ordersServicePath];
    const app = require("../src/app");
    const tokens = {
      customerA: signAccessToken(users[CUSTOMER_A]),
      customerB: signAccessToken(users[CUSTOMER_B]),
      admin: signAccessToken(users[ADMIN_ID]),
      staff: signAccessToken(users[STAFF_ID]),
    };

    server = http.createServer(app);
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
      server.listen(0, "127.0.0.1");
    });

    // Authentication is the real middleware and absent credentials cannot read private uploads.
    const unauthenticated = await request(server, "GET", `/api/v1/uploads/${UPLOAD_B}`);
    assert.equal(unauthenticated.status, 401);

    // Customers see the same not-found response for another customer's ID and an unknown ID.
    const foreignInfo = await request(server, "GET", `/api/v1/uploads/${UPLOAD_B}`, {
      token: tokens.customerA,
    });
    const unknownInfo = await request(server, "GET", "/api/v1/uploads/00000000-0000-4000-8000-000000000499", {
      token: tokens.customerA,
    });
    assert.equal(foreignInfo.status, 404);
    assert.equal(unknownInfo.status, foreignInfo.status);
    assert.equal(JSON.parse(unknownInfo.body).message, JSON.parse(foreignInfo.body).message);

    const foreignDownload = await request(server, "GET", `/api/v1/uploads/${UPLOAD_B}/download`, {
      token: tokens.customerA,
    });
    const unknownDownload = await request(
      server,
      "GET",
      "/api/v1/uploads/00000000-0000-4000-8000-000000000499/download",
      { token: tokens.customerA }
    );
    assert.equal(foreignDownload.status, 404);
    assert.equal(JSON.parse(foreignDownload.body).message, JSON.parse(unknownDownload.body).message);
    assert.equal(storageCalls.signedUrl, 0, "foreign files must not reach storage");

    const foreignHistory = await request(server, "GET", `/api/v1/uploads/${UPLOAD_B}/review-history`, {
      token: tokens.customerA,
    });
    assert.equal(foreignHistory.status, 404);

    const deleteCountBefore = databaseCalls.filter(({ sql }) =>
      /UPDATE uploads SET deleted_at/i.test(sql)
    ).length;
    const foreignDelete = await request(server, "DELETE", `/api/v1/uploads/${UPLOAD_B}`, {
      token: tokens.customerA,
    });
    const unknownDelete = await request(
      server,
      "DELETE",
      "/api/v1/uploads/00000000-0000-4000-8000-000000000499",
      { token: tokens.customerA }
    );
    assert.equal(foreignDelete.status, 404);
    assert.equal(JSON.parse(foreignDelete.body).message, JSON.parse(unknownDelete.body).message);
    assert.equal(
      databaseCalls.filter(({ sql }) => /UPDATE uploads SET deleted_at/i.test(sql)).length,
      deleteCountBefore,
      "foreign upload deletion must not update metadata"
    );
    assert.equal(storageCalls.delete, 0, "foreign upload deletion must not reach storage");

    // No customer update route exists; the separately guarded review endpoint remains admin-only.
    const customerUpdate = await request(server, "PATCH", `/api/v1/uploads/${UPLOAD_B}`, {
      token: tokens.customerA,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ originalName: "changed.pdf" }),
    });
    assert.equal(customerUpdate.status, 404);
    const customerReview = await request(server, "PATCH", `/api/v1/admin/artwork/${UPLOAD_B}/review`, {
      token: tokens.customerA,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewStatus: "approved" }),
    });
    assert.equal(customerReview.status, 403);
    const staffReview = await request(server, "PATCH", `/api/v1/admin/artwork/${UPLOAD_B}/review`, {
      token: tokens.staff,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewStatus: "approved" }),
    });
    assert.equal(staffReview.status, 403, "artwork review remains admin-only");

    // Listing/searching as a customer is owner-scoped; the other customer's filename is absent.
    const customerList = await request(server, "GET", "/api/v1/uploads?search=0402.pdf", {
      token: tokens.customerA,
    });
    assert.equal(customerList.status, 200);
    assert.deepEqual(JSON.parse(customerList.body).data, []);
    assert.ok(
      databaseCalls.some(({ sql }) => /u\.user_id = \$1/.test(sql)),
      "customer upload queries must be constrained to their user ID"
    );

    // A customer's upload is accessible to its owner, and signed storage URLs use only its stored path.
    const ownInfo = await request(server, "GET", `/api/v1/uploads/${UPLOAD_A}`, {
      token: tokens.customerA,
    });
    assert.equal(ownInfo.status, 200);
    assert.equal(JSON.parse(ownInfo.body).data.id, UPLOAD_A);
    const ownDownload = await request(server, "GET", `/api/v1/uploads/${UPLOAD_A}/download`, {
      token: tokens.customerA,
    });
    assert.equal(ownDownload.status, 302);
    assert.match(ownDownload.headers.location, /^https:\/\/storage\.example\.test\/signed\//);
    assert.equal(storageCalls.signedUrl, 1);

    // Deleting an unreferenced upload keeps the UUID lookup parameter typed and checks product metadata as text.
    const deleteCallsBefore = storageCalls.delete;
    const ownDelete = await request(server, "DELETE", `/api/v1/uploads/${DELETABLE_UPLOAD}`, {
      token: tokens.customerA,
    });
    assert.equal(ownDelete.status, 200, ownDelete.body);
    assert.equal(storageCalls.delete, deleteCallsBefore + 1);
    const deleteReferenceQuery = [...databaseCalls]
      .reverse()
      .find(({ sql }) => /product_images/i.test(sql));
    assert.ok(deleteReferenceQuery, "upload deletion must check product metadata references");
    assert.equal(deleteReferenceQuery.params[0], DELETABLE_UPLOAD);
    assert.equal(deleteReferenceQuery.params[1], DELETABLE_UPLOAD);
    assert.equal(typeof deleteReferenceQuery.params[1], "string");

    // Existing staff/admin permissions for direct upload access and global listing are retained.
    for (const roleToken of [tokens.staff, tokens.admin]) {
      const internalInfo = await request(server, "GET", `/api/v1/uploads/${UPLOAD_B}`, {
        token: roleToken,
      });
      assert.equal(internalInfo.status, 200);
      const internalList = await request(server, "GET", "/api/v1/uploads", { token: roleToken });
      assert.equal(internalList.status, 200);
      assert.ok(JSON.parse(internalList.body).data.some((upload) => upload.id === UPLOAD_B));
    }

    const adminReview = await request(server, "PATCH", `/api/v1/admin/artwork/${UPLOAD_B}/review`, {
      token: tokens.admin,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewStatus: "approved", reviewNotes: "Reviewed in isolated test" }),
    });
    assert.equal(adminReview.status, 200);
    assert.equal(JSON.parse(adminReview.body).data.reviewStatus, "approved");
    assert.equal(reviewNotifications, 1);
    const customerArtworkList = await request(server, "GET", "/api/v1/admin/artwork", {
      token: tokens.customerA,
    });
    assert.equal(customerArtworkList.status, 403);
    const staffArtworkList = await request(server, "GET", "/api/v1/admin/artwork", {
      token: tokens.staff,
    });
    assert.equal(staffArtworkList.status, 403, "artwork moderation list remains admin-only");
    const adminArtworkList = await request(server, "GET", "/api/v1/admin/artwork", {
      token: tokens.admin,
    });
    assert.equal(adminArtworkList.status, 200);

    // Proof endpoints expose uploaded files only through the owning order/customer chain.
    const ownProof = await request(server, "GET", `/api/v1/proofs/${PROOF_A}`, {
      token: tokens.customerA,
    });
    assert.equal(ownProof.status, 200);
    assert.equal(JSON.parse(ownProof.body).data.file.id, UPLOAD_A);
    const foreignProof = await request(server, "GET", `/api/v1/proofs/${PROOF_B}`, {
      token: tokens.customerA,
    });
    const unknownProof = await request(
      server,
      "GET",
      "/api/v1/proofs/00000000-0000-4000-8000-000000000599",
      { token: tokens.customerA }
    );
    assert.equal(foreignProof.status, 404);
    assert.equal(unknownProof.status, 404);
    assert.equal(JSON.parse(foreignProof.body).message, JSON.parse(unknownProof.body).message);
    const misassociatedProof = await request(server, "GET", `/api/v1/proofs/${MISASSOCIATED_PROOF}`, {
      token: tokens.customerA,
    });
    assert.equal(misassociatedProof.status, 404);
    const adminProof = await request(server, "GET", `/api/v1/proofs/${PROOF_B}`, {
      token: tokens.admin,
    });
    assert.equal(adminProof.status, 200);
    const foreignProofApproval = await request(server, "POST", `/api/v1/proofs/${PROOF_B}/approve`, {
      token: tokens.customerA,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(foreignProofApproval.status, 404);
    const foreignProofChanges = await request(
      server,
      "POST",
      `/api/v1/proofs/${PROOF_B}/request-changes`,
      {
        token: tokens.customerA,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback: "Changes requested by unauthorized customer" }),
      }
    );
    assert.equal(foreignProofChanges.status, 404);

    // Upload creation checks ownership of the supplied design before writing to storage.
    const foreignDesignMultipart = multipartBody({ designId: DESIGN_B });
    const savesBeforeForeignDesign = storageCalls.save;
    const foreignDesignUpload = await request(server, "POST", "/api/v1/uploads/artwork", {
      token: tokens.customerA,
      headers: { "Content-Type": `multipart/form-data; boundary=${foreignDesignMultipart.boundary}` },
      body: foreignDesignMultipart.body,
    });
    assert.equal(foreignDesignUpload.status, 404);
    assert.equal(storageCalls.save, savesBeforeForeignDesign);

    // Legitimate upload, design association, download, and order attachment still work.
    const ownMultipart = multipartBody({ designId: DESIGN_A });
    const createdUpload = await request(server, "POST", "/api/v1/uploads/artwork", {
      token: tokens.customerA,
      headers: { "Content-Type": `multipart/form-data; boundary=${ownMultipart.boundary}` },
      body: ownMultipart.body,
    });
    assert.equal(createdUpload.status, 201, createdUpload.body);
    const createdUploadData = JSON.parse(createdUpload.body).data;
    assert.equal(createdUploadData.id, GENERATED_UPLOAD);
    assert.equal(createdUploadData.userId, CUSTOMER_A);
    const createdInfo = await request(server, "GET", `/api/v1/uploads/${GENERATED_UPLOAD}`, {
      token: tokens.customerA,
    });
    assert.equal(createdInfo.status, 200, "an owner's design-associated upload remains accessible");

    const ownOrderAttach = await request(
      server,
      "PATCH",
      `/api/v1/orders/${ORDER_A}/items/${ITEM_ID}/artwork`,
      {
        token: tokens.customerA,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId: GENERATED_UPLOAD }),
      }
    );
    assert.equal(ownOrderAttach.status, 200);
    assert.equal(orderItemUpdates.length, 1);
    assert.equal(orderItemUpdates[0].uploadId, GENERATED_UPLOAD);

    // A foreign order is denied, and a foreign upload cannot be attached to the customer's own order.
    const foreignOrderAttach = await request(
      server,
      "PATCH",
      `/api/v1/orders/${ORDER_B}/items/${ITEM_ID}/artwork`,
      {
        token: tokens.customerA,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId: UPLOAD_B }),
      }
    );
    assert.equal(foreignOrderAttach.status, 403);
    const foreignUploadAttach = await request(
      server,
      "PATCH",
      `/api/v1/orders/${ORDER_A}/items/${ITEM_ID}/artwork`,
      {
        token: tokens.customerA,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId: UPLOAD_B }),
      }
    );
    assert.equal(foreignUploadAttach.status, 422);
    assert.equal(orderItemUpdates.length, 1, "rejected cross-customer references must not update the order item");

    // Order creation scopes referenced design/upload IDs to the customer as well.
    const createOrderWithForeignUpload = await request(server, "POST", "/api/v1/orders", {
      token: tokens.customerA,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: DESIGN_A, quantity: 1, uploadId: UPLOAD_B }],
      }),
    });
    assert.equal(createOrderWithForeignUpload.status, 422);
    assert.equal(JSON.parse(createOrderWithForeignUpload.body).message, "Upload not found");
    const createOrderWithForeignDesign = await request(server, "POST", "/api/v1/orders", {
      token: tokens.customerA,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: DESIGN_A, quantity: 1, designId: DESIGN_B }],
      }),
    });
    assert.equal(createOrderWithForeignDesign.status, 422);
    assert.equal(JSON.parse(createOrderWithForeignDesign.body).message, "Design not found");

    // An upload whose design association belongs to another customer is not exposed to the upload owner.
    const misassociated = await request(server, "GET", `/api/v1/uploads/${MISASSOCIATED_UPLOAD}`, {
      token: tokens.customerA,
    });
    assert.equal(misassociated.status, 404);

    // Path identifiers are UUID-validated, and corrupted traversal metadata cannot reach storage.
    const invalidId = await request(server, "GET", "/api/v1/uploads/not-a-uuid/download", {
      token: tokens.customerA,
    });
    assert.equal(invalidId.status, 422);
    const traversalId = await request(
      server,
      "GET",
      "/api/v1/uploads/%2e%2e%2fprivate%2fsecret/download",
      { token: tokens.customerA }
    );
    assert.ok([404, 422].includes(traversalId.status), `unexpected traversal response ${traversalId.status}`);
    const absolutePathCallsBeforeTraversal = storageCalls.absolutePath;
    const traversalDownload = await request(
      server,
      "GET",
      `/api/v1/uploads/${TRAVERSAL_UPLOAD}/download`,
      { token: tokens.customerA }
    );
    assert.equal(traversalDownload.status, 404);
    assert.equal(storageCalls.absolutePath, absolutePathCallsBeforeTraversal);
    const deleteCallsBeforeTraversal = storageCalls.delete;
    const traversalDelete = await request(server, "DELETE", `/api/v1/uploads/${TRAVERSAL_UPLOAD}`, {
      token: tokens.customerA,
    });
    assert.equal(traversalDelete.status, 404);
    assert.equal(storageCalls.delete, deleteCallsBeforeTraversal);

    console.log(
      "upload-ownership-http-test passed: auth; owner-only metadata/download/delete/history; customer listing isolation; admin/staff permissions; design/order ownership; successful upload/download/order attachment; UUID and storage traversal guards."
    );
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    env.nodeEnv = originalEnv.nodeEnv;
    env.isProduction = originalEnv.isProduction;
    env.jwtAccessSecret = originalEnv.jwtAccessSecret;

    database.query = original.query;
    database.withTransaction = original.withTransaction;
    storage.saveBuffer = original.saveBuffer;
    storage.createDownloadUrl = original.createDownloadUrl;
    storage.getAbsolutePath = original.getAbsolutePath;
    storage.deleteStoredFile = original.deleteStoredFile;
    notifications.createNotification = original.createNotification;
    audit.logAudit = original.logAudit;

    if (originalCache.auth) require.cache[authPath] = originalCache.auth;
    else delete require.cache[authPath];
    if (originalCache.app) require.cache[appPath] = originalCache.app;
    else delete require.cache[appPath];
    if (originalCache.uploads) require.cache[uploadServicePath] = originalCache.uploads;
    else delete require.cache[uploadServicePath];
    if (originalCache.orders) require.cache[ordersServicePath] = originalCache.orders;
    else delete require.cache[ordersServicePath];
  }
}

function filterUploads(sql, params) {
  const normalized = sql.toLowerCase();
  let rows = Array.from(uploadRows.values()).filter((upload) => !upload.deleted_at);
  if (normalized.includes("u.user_id = $1")) {
    rows = rows.filter((upload) => upload.user_id === params[0]);
  }
  if (normalized.includes("u.kind = $")) {
    const kind = params.find((value) => ["artwork", "logo", "image", "proof", "variable_data"].includes(value));
    if (kind) rows = rows.filter((upload) => upload.kind === kind);
  }
  if (normalized.includes("u.review_status = $")) {
    const reviewStatus = params.find((value) =>
      ["uploaded", "under_review", "approved", "changes_required"].includes(value)
    );
    if (reviewStatus) rows = rows.filter((upload) => upload.review_status === reviewStatus);
  }
  if (normalized.includes("ilike")) {
    const search = params.find((value) => typeof value === "string" && value.startsWith("%"));
    if (search) {
      const needle = search.slice(1, -1).toLowerCase();
      rows = rows.filter((upload) =>
        [upload.original_name, upload.file_name, users[upload.user_id]?.name, users[upload.user_id]?.email]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle))
      );
    }
  }
  return rows;
}

main().catch((error) => {
  console.error("upload-ownership-http-test failed:", error);
  process.exitCode = 1;
});
