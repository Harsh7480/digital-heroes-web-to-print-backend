process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const { parseCsv, validateRows } = require("../src/services/csv.service");

const ownerId = "00000000-0000-4000-8000-000000000001";
const otherUserId = "00000000-0000-4000-8000-000000000003";
const jobId = "00000000-0000-4000-8000-000000000002";
let job = {
  id: jobId,
  user_id: ownerId,
  name: "test.csv",
  status: "uploaded",
  columns: ["Name", "Number"],
  mapping: {},
  errors: [{ stage: "csv_parse", rowNumber: 2, message: "Irregular CSV row" }],
};

async function main() {
  const parsed = parseCsv(Buffer.from("\uFEFFName,Number\nAsha,07\nRavi,12\n", "utf8"));
  assert.deepEqual(parsed.columns, ["Name", "Number"]);
  assert.deepEqual(parsed.rows[0], { Name: "Asha", Number: "07" });
  assert.equal(parsed.errors.length, 0);

  const irregular = parseCsv(Buffer.from("Name,Number\nAsha\nRavi,12,extra\n", "utf8"));
  assert.equal(irregular.errors.length, 2);
  assert.match(irregular.errors[0].message, /expected 2/);

  assert.throws(
    () => parseCsv(Buffer.from([0x4e, 0x00, 0x61, 0x00])),
    /binary data/
  );
  assert.throws(
    () => parseCsv(Buffer.from([0xff, 0xfe, 0xfd])),
    /valid UTF-8/
  );

  const rowErrors = validateRows(
    [{ Name: "Asha", Number: "07" }, { Name: "", Number: "07" }],
    ["Name", "Number"],
    ["Number"]
  );
  assert.equal(rowErrors.length, 2);

  let updateCount = 0;
  database.query = async (sql, params = []) => {
    if (/SELECT \* FROM variable_data_jobs/.test(sql)) {
      return { rows: [{ ...job }] };
    }
    if (/SELECT \* FROM variable_data_rows/.test(sql)) {
      return {
        rows: [
          { data: { Name: "Asha", Number: "07" } },
          { data: { Name: "", Number: "07" } },
        ],
      };
    }
    if (/UPDATE variable_data_jobs/.test(sql)) {
      updateCount += 1;
      return {
        rows: [
          {
            ...job,
            status: params[1],
            errors: JSON.parse(params[2]),
            mapping: params[3],
            error_rows: params[4],
          },
        ],
      };
    }
    throw new Error(`Unexpected database query in test: ${sql}`);
  };
  const service = require("../src/modules/variable-data/variable-data.service");

  const mappings = service.validateFieldMappings(["Name", "Number"], [
    { column: "Name", label: "Customer name", size: 18, required: true },
    { column: "Number", label: "Badge number", size: 24, unique: true },
  ]);
  assert.equal(mappings[0].required, true);
  assert.equal(mappings[1].unique, true);
  assert.throws(() => service.validateFieldMappings(["Name"], undefined), /Map at least one/);
  assert.throws(
    () => service.validateFieldMappings(["Name"], [{ column: "Missing", label: "Customer", size: 12 }]),
    /does not exist/
  );
  assert.throws(
    () => service.validateFieldMappings(["Name", "Alias"], [
      { column: "Name", label: "Name", size: 12 },
      { column: "Alias", label: "name", size: 12 },
    ]),
    /mapped more than once/
  );

  const validation = await service.validateJob(jobId, ownerId, "customer", {
    requiredColumns: [],
    uniqueColumns: [],
    mapping: {
      fields: [
        { column: "Name", label: "Customer name", size: 18, required: true },
        { column: "Number", label: "Badge number", size: 24, unique: true },
      ],
    },
  });
  assert.equal(validation.valid, false);
  assert.equal(validation.errors.length, 3, "structural, required-value, and duplicate-value errors should persist");
  assert.equal(validation.job.errorRows, 3);
  assert.equal(updateCount, 1);

  job = { ...job, user_id: otherUserId };
  await assert.rejects(
    () => service.validateJob(jobId, ownerId, "customer", { mapping: { fields: mappings } }),
    /cannot access/
  );
  job = { ...job, user_id: ownerId };

  await assert.rejects(() => service.generateJob(jobId, ownerId, "customer"), /generation is paused/);
  assert.equal(updateCount, 1, "paused generation must not update a job or create output files");

  console.log("Variable-data tests passed: UTF-8 CSV parsing, structural/value validation, mappings, and production-generation gate.");
}

main().catch((error) => {
  console.error("Variable-data tests failed:", error);
  process.exitCode = 1;
});
