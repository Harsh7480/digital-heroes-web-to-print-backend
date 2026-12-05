process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const storage = require("../src/services/storage.service");

const adminId = "00000000-0000-4000-8000-000000000008";
const customerId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000002";
const orderItemId = "00000000-0000-4000-8000-000000000003";
const designId = "00000000-0000-4000-8000-000000000004";
const proofId = "00000000-0000-4000-8000-000000000005";
const productionJobId = "00000000-0000-4000-8000-000000000006";
const csvJobId = "00000000-0000-4000-8000-000000000007";
const blockedSpecJobId = "00000000-0000-4000-8000-000000000009";
const blockedProofJobId = "00000000-0000-4000-8000-000000000010";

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
  order_number: "CSV-ISOLATED-TEST",
  status: "paid",
};

const orderItem = {
  id: orderItemId,
  order_id: orderId,
  product_id: "00000000-0000-4000-8000-000000000011",
  product_slug: "fixture-number",
  product_name: "Fixture Number",
  product_metadata: { proof_required: true, printSpecifications: { default: specification } },
  design_id: designId,
  saved_design_id: designId,
  design_user_id: customerId,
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
    trimShape: "rectangle",
  },
  design_version: 1,
  design_deleted_at: null,
  configuration: { size: "default" },
  upload_id: null,
};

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

function makeJob(id, status = "validated") {
  return {
    id,
    user_id: adminId,
    order_id: orderId,
    name: "isolated.csv",
    status,
    total_rows: 4,
    processed_rows: 0,
    error_rows: 0,
    columns: ["Number"],
    mapping: { orderItemId, fields },
    errors: [{
      rowNumber: 4,
      column: "Number",
      stage: "row_validation",
      message: "Row 4 is missing a value for Number",
    }],
  };
}

function makeRows(jobId) {
  return [
    { id: `${jobId}-r1`, job_id: jobId, row_number: 2, data: { Number: "07" }, status: "pending", error: null },
    { id: `${jobId}-r2`, job_id: jobId, row_number: 3, data: { Number: "07" }, status: "pending", error: null },
    { id: `${jobId}-r3`, job_id: jobId, row_number: 4, data: { Number: "" }, status: "pending", error: null },
    { id: `${jobId}-r4`, job_id: jobId, row_number: 5, data: { Number: "X".repeat(100) }, status: "pending", error: null },
  ];
}

const jobs = new Map([
  [csvJobId, makeJob(csvJobId)],
  [blockedSpecJobId, makeJob(blockedSpecJobId)],
  [blockedProofJobId, makeJob(blockedProofJobId)],
]);
const rowsByJob = new Map([...jobs.keys()].map((id) => [id, makeRows(id)]));
const productionRows = [];
let currentSpecification = specification;
let proofStatus = "approved";
let storageWrites = 0;
let storageDeletes = 0;
let fileSequence = 0;

function copyRow(row) {
  return { ...row, data: { ...row.data } };
}

database.query = async (sql, params = []) => {
  if (/SELECT \* FROM variable_data_jobs WHERE id = \$1/.test(sql)) {
    const job = jobs.get(params[0]);
    return { rows: job ? [{ ...job, mapping: { ...job.mapping } }] : [] };
  }
  if (/FROM orders o/.test(sql)) return { rows: [{ ...order }] };
  if (/FROM order_items oi/.test(sql)) {
    return {
      rows: [{
        ...orderItem,
        product_metadata: {
          ...orderItem.product_metadata,
          printSpecifications: { default: currentSpecification },
        },
      }],
    };
  }
  if (/FROM proofs/.test(sql)) {
    return { rows: [{ id: proofId, version: 1, status: proofStatus }] };
  }
  if (/SELECT review_status[\s\S]*FROM uploads/.test(sql)) return { rows: [] };
  if (/SELECT id FROM production_jobs WHERE order_id/.test(sql)) return { rows: [{ id: productionJobId }] };
  if (/SELECT \* FROM variable_data_rows/.test(sql)) {
    return { rows: (rowsByJob.get(params[0]) || []).map(copyRow) };
  }
  if (/SELECT status, COUNT\(\*\)::int AS count FROM variable_data_rows/.test(sql)) {
    const counts = new Map();
    for (const row of rowsByJob.get(params[0]) || []) {
      counts.set(row.status, (counts.get(row.status) || 0) + 1);
    }
    return { rows: [...counts].map(([status, count]) => ({ status, count })) };
  }
  if (/UPDATE variable_data_jobs[\s\S]*SET status = 'processing'/.test(sql)) {
    const job = jobs.get(params[0]);
    if (!job || !["validated", "failed"].includes(job.status)) return { rows: [] };
    job.status = "processing";
    return { rows: [{ id: job.id }] };
  }
  if (/UPDATE variable_data_rows SET status = 'failed'/.test(sql)) {
    const row = rowsByJob.get(params[1])?.find((entry) => entry.id === params[0]);
    if (row) {
      row.status = "failed";
      row.error = params[2];
    }
    return { rows: row ? [{ id: row.id }] : [] };
  }
  if (/UPDATE variable_data_jobs[\s\S]*SET status = \$2/.test(sql)) {
    const job = jobs.get(params[0]);
    Object.assign(job, {
      status: params[1],
      processed_rows: params[2],
      error_rows: params[3],
      errors: JSON.parse(params[4]),
    });
    return { rows: [{ ...job }] };
  }
  if (/JOIN production_files pf/.test(sql)) {
    const jobId = params[0];
    return {
      rows: productionRows
        .filter((file) => file.metadata.variableDataJobId === jobId)
        .map((file) => ({
          ...file,
          row_id: file.metadata.variableDataRowId,
          row_number: file.metadata.csvRowNumber,
        })),
    };
  }
  throw new Error(`Unexpected isolated variable-data query: ${sql}`);
};

database.withTransaction = async (callback) => callback({
  query: async (sql, params = []) => {
    if (/INSERT INTO production_files/.test(sql)) {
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
      productionRows.push(file);
      return { rows: [file] };
    }
    if (/UPDATE variable_data_rows SET status = 'generated'/.test(sql)) {
      const row = rowsByJob.get(params[1])?.find((entry) => entry.id === params[0]);
      if (row) {
        row.status = "generated";
        row.error = null;
      }
      return { rows: row ? [{ id: row.id }] : [] };
    }
    throw new Error(`Unexpected isolated transaction query: ${sql}`);
  },
});

storage.saveBuffer = async ({ folder, fileName, buffer }) => {
  storageWrites += 1;
  return {
    provider: "local",
    storagePath: `${folder}/${fileName}`,
    sizeBytes: buffer.length,
  };
};
storage.deleteStoredFile = async () => {
  storageDeletes += 1;
};

const variableData = require("../src/modules/variable-data/variable-data.service");

async function main() {
  await assert.rejects(
    () => variableData.generateJob(csvJobId, customerId, "customer"),
    (error) => error.statusCode === 403
  );

  const result = await variableData.generateJob(csvJobId, adminId, "admin");
  assert.equal(result.completedRows, 2, "Valid rows must generate even when other rows fail");
  assert.equal(result.failedRows, 2, "Invalid and overflowing rows must be reported individually");
  assert.equal(result.generatedFiles, 4, "Each generated row must produce its PDF and PNG");
  assert.equal(result.job.status, "failed", "A mixed-success job must expose its failed rows");
  assert.equal(result.job.processedRows, 4);
  assert.equal(result.job.errorRows, 2);
  assert.deepEqual(
    rowsByJob.get(csvJobId).map((row) => row.status),
    ["generated", "generated", "failed", "failed"]
  );
  assert.equal(productionRows.length, 4);
  assert.equal(productionRows.every((file) => file.order_id === orderId), true);
  assert.equal(productionRows.every((file) => file.proof_id === proofId), true);
  assert.equal(productionRows.every((file) => file.metadata.adminConfirmedSpecification), true);
  assert.deepEqual(rowsByJob.get(csvJobId)[0].data, rowsByJob.get(csvJobId)[1].data, "Duplicate CSV values must remain separate rows");
  assert.equal(new Set(productionRows.map((file) => file.file_name)).size, 4);
  for (const file of productionRows) {
    const rowNumber = file.metadata.csvRowNumber;
    const fileType = file.file_type;
    const expectedName = new RegExp(
      `^CSV-ISOLATED-TEST_fixture-number_\\d{4}-\\d{2}-\\d{2}_item-${orderItemId}_gen-${file.metadata.generationId}_row-${String(rowNumber).padStart(4, "0")}_${fileType}\\.${fileType}$`
    );
    assert.match(file.file_name, expectedName);
    assert.match(
      file.storage_path,
      new RegExp(`^CSV-ISOLATED-TEST/fixture-number/\\d{4}-\\d{2}-\\d{2}/${expectedName.source.slice(1, -1)}`)
    );
  }
  assert.equal(storageWrites, 4);
  assert.equal(storageDeletes, 0, "Successful row outputs must not be deleted when other rows fail");

  const files = await variableData.getFiles(csvJobId, adminId, "admin");
  assert.equal(files.files.length, 4);
  assert.equal(files.files.every((file) => file.downloadUrl.includes("/production-files/")), true);
  assert.equal(files.files.some((file) => file.downloadUrl.includes("isolated/")), false);
  await assert.rejects(
    () => variableData.getFiles(csvJobId, customerId, "customer"),
    (error) => error.statusCode === 403
  );

  currentSpecification = { ...specification, adminConfirmed: false };
  await assert.rejects(
    () => variableData.generateJob(blockedSpecJobId, adminId, "admin"),
    (error) => error.statusCode === 409 && error.details?.reasons?.some((reason) => /confirmation/.test(reason))
  );
  assert.equal(storageWrites, 4, "Unconfirmed print specifications must block output writes");

  currentSpecification = specification;
  proofStatus = "awaiting_approval";
  await assert.rejects(
    () => variableData.generateJob(blockedProofJobId, adminId, "admin"),
    (error) => error.statusCode === 409 && error.details?.reasons?.some((reason) => /latest proof/.test(reason))
  );
  assert.equal(storageWrites, 4, "Unapproved proofs must block output writes");
  assert.equal(storageDeletes, 0);

  console.log("Variable-data production tests passed: per-row PDF/PNG, isolated row failures, spec/proof gates, and internal-only files.");
}

main().catch((error) => {
  console.error("Variable-data production tests failed:", error);
  process.exitCode = 1;
});
