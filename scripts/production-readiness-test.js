process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");

const ownerId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000002";
const itemId = "00000000-0000-4000-8000-000000000003";
const designId = "00000000-0000-4000-8000-000000000004";
const artworkUploadId = "00000000-0000-4000-8000-000000000005";

const confirmedSpecification = {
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

const fixture = {
  orderStatus: "paid",
  specification: confirmedSpecification,
  proofStatus: "approved",
  artworkReviewStatus: "approved",
  designSizeLabel: "default",
};

const order = {
  id: orderId,
  user_id: ownerId,
  status: "paid",
  order_number: "ISOLATED-TEST",
};

const orderItem = {
  id: itemId,
  order_id: orderId,
  product_id: "00000000-0000-4000-8000-000000000006",
  product_slug: "fixture-product",
  product_name: "Specification fixture",
  product_metadata: {
    proof_required: true,
    printSpecifications: { default: confirmedSpecification },
  },
  design_id: designId,
  saved_design_id: designId,
  design_user_id: ownerId,
  design_canvas_json: {
    objects: [{
      type: "textbox",
      text: "{{number}}",
      left: 20,
      top: 20,
      width: 60,
      height: 32,
      scaleX: 1,
      scaleY: 1,
      originX: "left",
      originY: "top",
      fontSize: 24,
      fontFamily: "Arial",
      fill: "#111111",
    }],
  },
  design_printable_area: {
    sizeLabel: "default",
    widthMm: 100,
    heightMm: 50,
    bleedMm: 3,
    pixelsPerMm: 2,
  },
  design_version: 1,
  design_deleted_at: null,
  configuration: { size: "default" },
  upload_id: artworkUploadId,
};

let storageWrites = 0;
database.query = async (sql) => {
  if (/FROM orders o/.test(sql)) {
    return { rows: [{ ...order, status: fixture.orderStatus }] };
  }
  if (/FROM order_items oi/.test(sql)) {
    return {
      rows: [{
        ...orderItem,
        product_metadata: {
          ...orderItem.product_metadata,
          printSpecifications: { default: fixture.specification },
        },
        design_printable_area: {
          ...orderItem.design_printable_area,
          sizeLabel: fixture.designSizeLabel,
        },
      }],
    };
  }
  if (/FROM proofs/.test(sql)) {
    return { rows: [{ id: "00000000-0000-4000-8000-000000000007", status: fixture.proofStatus, version: 1 }] };
  }
  if (/SELECT review_status[\s\S]*FROM uploads/.test(sql)) {
    return { rows: [{ review_status: fixture.artworkReviewStatus }] };
  }
  if (/SELECT id FROM production_jobs WHERE order_id/.test(sql)) {
    return { rows: [] };
  }
  throw new Error(`Unexpected production-readiness test query: ${sql}`);
};
database.withTransaction = async (callback) => callback({ query: database.query });
storage.saveBuffer = async () => {
  storageWrites += 1;
  return { provider: "local", storagePath: "test-only", sizeBytes: 1 };
};

const productionFiles = require("../src/modules/production-files/production-files.service");

async function assertGenerationBlocked(reason) {
  const writesBefore = storageWrites;
  await assert.rejects(
    () => productionFiles.generateFiles(orderId, {}, "00000000-0000-4000-8000-000000000008", "admin"),
    (error) => error.statusCode === 409 && error.details?.reasons?.some((entry) => entry.includes(reason))
  );
  assert.equal(storageWrites, writesBefore, "Blocked production generation must not write files");
}

async function main() {
  let readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, true, "Confirmed specs, approved proof/artwork, and an eligible order pass readiness");
  const fields = [{
    column: "Number",
    label: "number",
    size: 24,
    minFontSize: 8,
    maxFontSize: 24,
    tracking: 0,
    required: true,
    unique: false,
  }];
  const context = await productionFiles.prepareVariableDataProduction(
    orderId,
    itemId,
    "00000000-0000-4000-8000-000000000008",
    "admin",
    fields
  );
  const rowOutputs = await productionFiles.renderVariableDataRow(context, {
    data: { Number: "07" },
    rowNumber: 2,
    variableDataJobId: "00000000-0000-4000-8000-000000000009",
    variableDataRowId: "00000000-0000-4000-8000-000000000010",
  });
  assert.deepEqual(rowOutputs.outputs.map((output) => output.type), ["pdf", "png"]);
  assert.ok(rowOutputs.outputs.every((output) => output.buffer.length > 0));
  assert.equal(rowOutputs.outputs[0].metadata.adminConfirmedSpecification, true);
  assert.equal(rowOutputs.outputs[0].metadata.proofId, "00000000-0000-4000-8000-000000000007");
  assert.match(rowOutputs.outputs[0].fileName, /_row-0002_pdf\.pdf$/);
  assert.match(rowOutputs.outputs[1].fileName, /_row-0002_png\.png$/);
  assert.equal(
    rowOutputs.outputs[0].fileName.replace(/_pdf\.pdf$/, ""),
    rowOutputs.outputs[1].fileName.replace(/_png\.png$/, "")
  );
  assert.equal(storageWrites, 0, "In-memory row rendering must not persist production files");

  fixture.orderStatus = "pending";
  readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, false);
  assert.ok(readiness.reasons.some((reason) => reason.includes("not eligible")));
  await assert.rejects(
    () => productionFiles.generateFiles(orderId, {}, "00000000-0000-4000-8000-000000000008", "admin"),
    (error) => error.statusCode === 409 && /cannot be generated while the order is pending/.test(error.message)
  );

  fixture.orderStatus = "paid";
  fixture.specification = { ...confirmedSpecification, adminConfirmed: false };
  readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, false);
  assert.ok(readiness.reasons.some((reason) => reason.includes("confirmation")));
  await assertGenerationBlocked("confirmation");
  await assert.rejects(
    () => productionFiles.prepareVariableDataProduction(orderId, itemId, "00000000-0000-4000-8000-000000000008", "admin", fields),
    (error) => error.statusCode === 409
  );

  fixture.specification = confirmedSpecification;
  fixture.proofStatus = "awaiting_approval";
  readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, false);
  assert.ok(readiness.reasons.some((reason) => reason.includes("latest proof")));
  await assertGenerationBlocked("latest proof");
  await assert.rejects(
    () => productionFiles.prepareVariableDataProduction(orderId, itemId, "00000000-0000-4000-8000-000000000008", "admin", fields),
    (error) => error.statusCode === 409
  );

  fixture.proofStatus = "approved";
  fixture.artworkReviewStatus = "pending";
  readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, false);
  assert.ok(readiness.reasons.some((reason) => reason.includes("must be approved")));
  await assertGenerationBlocked("must be approved");

  fixture.artworkReviewStatus = "approved";
  fixture.designSizeLabel = "different-size";
  readiness = await productionFiles.getProductionReadiness(orderId);
  assert.equal(readiness.eligible, false);
  assert.ok(readiness.reasons.some((reason) => reason.includes("saved design size")));
  await assertGenerationBlocked("saved design size");

  assert.equal(storageWrites, 0, "Readiness test fixtures must not create production files");
  console.log("Production readiness tests passed: eligible fixture and order/spec/proof/artwork/size gates.");
}

main().catch((error) => {
  console.error("Production readiness tests failed:", error);
  process.exitCode = 1;
});
