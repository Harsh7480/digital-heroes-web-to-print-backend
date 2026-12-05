process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");
const renderer = require("../src/services/design-renderer.service");
const fileGeneration = require("../src/services/file-generation.service");
const notifications = require("../src/services/notification.service");

const adminId = "00000000-0000-4000-8000-000000000001";
const customerId = "00000000-0000-4000-8000-000000000002";
const orderId = "00000000-0000-4000-8000-000000000003";
const itemId = "00000000-0000-4000-8000-000000000004";
const designId = "00000000-0000-4000-8000-000000000005";
const proofId = "00000000-0000-4000-8000-000000000006";
const productionJobId = "00000000-0000-4000-8000-000000000007";

const specification = {
  widthMm: 100,
  heightMm: 50,
  bleedMm: 3,
  safeMarginMm: 4,
  dpi: 300,
  minImageDpi: 300,
  trimShape: "rectangle",
  cropMarks: true,
  adminConfirmed: true,
};

const order = {
  id: orderId,
  user_id: customerId,
  order_number: "DH/2026 #07",
  status: "paid",
};

const item = {
  id: itemId,
  order_id: orderId,
  product_id: "00000000-0000-4000-8000-000000000008",
  product_slug: "Race numbers/MTB #1",
  product_name: "Race numbers",
  product_metadata: { proof_required: true, printSpecifications: { default: specification } },
  design_id: designId,
  saved_design_id: designId,
  design_user_id: customerId,
  design_canvas_json: { objects: [{ type: "textbox", text: "STATIC", left: 2, top: 2, width: 10, height: 10 }] },
  design_printable_area: { sizeLabel: "default", widthMm: 100, heightMm: 50, bleedMm: 3, pixelsPerMm: 2 },
  design_version: 1,
  design_deleted_at: null,
  configuration: { size: "default" },
  upload_id: null,
};

const savedFiles = [];
const storageWrites = [];
let fileSequence = 0;

database.query = async (sql) => {
  if (/FROM orders o/.test(sql)) {
    return { rows: [{ ...order, customer_name: "Test Customer", customer_email: "customer@example.test" }] };
  }
  if (/FROM order_items oi/.test(sql)) return { rows: [{ ...item }] };
  if (/FROM proofs/.test(sql)) return { rows: [{ id: proofId, version: 1, status: "approved" }] };
  if (/SELECT COUNT\(\*\)::int AS total FROM production_files/.test(sql)) {
    return { rows: [{ total: savedFiles.length }] };
  }
  if (/SELECT id FROM production_jobs WHERE order_id/.test(sql)) {
    return { rows: [{ id: productionJobId }] };
  }
  throw new Error(`Unexpected production naming test query: ${sql}`);
};

database.withTransaction = async (callback) => callback({
  query: async (sql, params = []) => {
    if (!/INSERT INTO production_files/.test(sql)) {
      throw new Error(`Unexpected production naming transaction query: ${sql}`);
    }
    const file = {
      id: `00000000-0000-4000-8000-${String(++fileSequence).padStart(12, "0")}`,
      order_id: params[0],
      job_id: params[1],
      order_item_id: params[2],
      design_id: params[3],
      proof_id: params[4],
      generation_id: params[5],
      file_type: params[6],
      file_name: params[7],
      storage_provider: params[8],
      storage_path: params[9],
      size_bytes: params[10],
      status: params[11],
      metadata: JSON.parse(params[12]),
    };
    savedFiles.push(file);
    return { rows: [file] };
  },
});

storage.saveBuffer = async ({ category, folder, fileName, buffer }) => {
  storageWrites.push({ category, folder, fileName });
  return {
    provider: "local",
    storagePath: `${folder}/${fileName}`,
    sizeBytes: buffer.length,
  };
};
renderer.buildDesignProductionPng = async () => ({
  buffer: Buffer.from("isolated-png"),
  specification,
  warnings: [],
  imageResolutions: [],
  widthPx: 100,
  heightPx: 50,
});
fileGeneration.buildDesignProductionPdf = async () => Buffer.from("isolated-pdf");
notifications.createNotification = async () => {};
notifications.notifyRoles = async () => {};

const productionFiles = require("../src/modules/production-files/production-files.service");

async function main() {
  const first = await productionFiles.generateFiles(orderId, {}, adminId, "admin");
  assert.equal(first.generated, 2);
  const second = await productionFiles.generateFiles(orderId, { force: true }, adminId, "admin");
  assert.equal(second.generated, 2);

  assert.equal(storageWrites.length, 4);
  assert.equal(new Set(savedFiles.map((file) => file.file_name)).size, 4);
  assert.deepEqual(
    new Set(savedFiles.map((file) => file.file_type)),
    new Set(["pdf", "png"])
  );
  for (const [index, file] of savedFiles.entries()) {
    const expected = new RegExp(
      `^DH-2026-07_Race-numbers-MTB-1_\\d{4}-\\d{2}-\\d{2}_item-${itemId}_gen-${file.generation_id}_${file.file_type}\\.${file.file_type}$`
    );
    assert.match(file.file_name, expected);
    assert.equal(file.storage_path, `${storageWrites[index].folder}/${file.file_name}`);
    assert.equal(storageWrites[index].category, "production");
    assert.equal(file.proof_id, proofId);
  }
  assert.equal(
    new Set(storageWrites.map((entry) => entry.folder)).size,
    1,
    "PDF/PNG and repeated generations should remain grouped in the same order/product/date directory"
  );
  assert.match(storageWrites[0].folder, /^DH-2026-07\/Race-numbers-MTB-1\/\d{4}-\d{2}-\d{2}$/);

  console.log("Normal production generation naming tests passed: safe PRD names, grouped paths, output formats and unique generations.");
}

main().catch((error) => {
  console.error("Normal production generation naming tests failed:", error);
  process.exitCode = 1;
});
