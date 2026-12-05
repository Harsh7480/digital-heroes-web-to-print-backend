process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const { createCanvas } = require("@napi-rs/canvas");
const database = require("../src/config/database");
const { parseCsv, validateRows } = require("../src/services/csv.service");
const {
  applyVariableDataPlaceholders,
  fitVariableText,
  validateVariableDataMappings,
} = require("../src/services/design-renderer.service");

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
  assert.deepEqual(parsed.rowNumbers, [2, 3]);
  assert.equal(parsed.errors.length, 0);
  assert.throws(() => parseCsv(Buffer.from('Name,Number\n"unterminated,07\n', "utf8")), /could not be parsed/);

  const irregular = parseCsv(Buffer.from("Name,Number\nAsha\nRavi,12,extra\n", "utf8"));
  assert.equal(irregular.errors.length, 2);
  assert.match(irregular.errors[0].message, /expected 2/);
  assert.deepEqual(irregular.rowNumbers, [2, 3]);
  assert.throws(() => parseCsv(Buffer.from("Name,Name\nAsha,Ravi\n", "utf8")), /Duplicate CSV column/);
  const emptyData = parseCsv(Buffer.from("Name,Number\n", "utf8"));
  assert.equal(emptyData.rows.length, 0);
  assert.match(validateRows(emptyData.rows)[0].message, /no data rows/);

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
    ["Number"],
    [2, 8]
  );
  assert.equal(rowErrors.length, 2);
  assert.deepEqual(rowErrors.map((error) => error.rowNumber), [8, 8]);

  const mappedCanvas = applyVariableDataPlaceholders(
    { objects: [{ type: "textbox", text: "Race {{ number }}", fontSize: 24 }] },
    [{ column: "Number", label: "number", size: 24, minFontSize: 10, maxFontSize: 24, tracking: 1 }],
    { Number: "007" }
  );
  assert.equal(mappedCanvas.objects[0].text, "Race 007");
  assert.equal(mappedCanvas.objects[0].fontSize, 24);
  assert.equal(mappedCanvas.objects[0].variableTextFit.minFontSize, 10);
  assert.equal(mappedCanvas.objects[0].charSpacing, 1);
  assert.doesNotThrow(() =>
    validateVariableDataMappings(
      { objects: [{ type: "textbox", text: "{{number}}" }] },
      [{ column: "Number", label: "number" }]
    )
  );
  assert.throws(
    () =>
      validateVariableDataMappings(
        { objects: [{ type: "textbox", text: "{{number}}" }] },
        [{ column: "Number", label: "badge_number" }]
      ),
    /must match every/
  );
  assert.throws(
    () =>
      applyVariableDataPlaceholders(
        { objects: [{ type: "textbox", text: "{{unknown}}", fontSize: 24 }] },
        [{ column: "Number", label: "number", size: 24 }],
        { Number: "007" }
      ),
    /must match every/
  );
  const context = createCanvas(200, 100).getContext("2d");
  const fitted = fitVariableText(context, "VARIABLE DATA", 200, 18, {
    fontFamily: "Arial",
    fontWeight: "400",
    fontStyle: "",
    startingFontSize: 24,
    minFontSize: 6,
    maxFontSize: 24,
    tracking: 1,
  });
  assert.ok(fitted.fontSize < 24 && fitted.fontSize >= 6);
  assert.throws(
    () =>
      fitVariableText(context, "X".repeat(100), 20, 10, {
        fontFamily: "Arial",
        fontWeight: "400",
        fontStyle: "",
        startingFontSize: 24,
        minFontSize: 6,
        maxFontSize: 24,
        tracking: 0,
      }),
    /does not fit/
  );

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
    { column: "Name", label: "customer_name", size: 18, minFontSize: 8, maxFontSize: 24, tracking: 0.5, required: true },
    { column: "Number", label: "badge_number", size: 24, minFontSize: 8, maxFontSize: 24, tracking: 0, unique: true },
  ]);
  assert.equal(mappings[0].required, true);
  assert.equal(mappings[1].unique, true);
  assert.equal(mappings[0].minFontSize, 8);
  assert.equal(mappings[0].tracking, 0.5);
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
  assert.throws(
    () => service.validateFieldMappings(["Name"], [
      { column: "Name", label: "name", size: 24, minFontSize: 30, maxFontSize: 20 },
    ]),
    /minimum <= starting <= maximum/
  );
  assert.throws(
    () => service.validateFieldMappings(["Name"], [
      { column: "Name", label: "name", size: 24, minFontSize: 6, maxFontSize: 20 },
    ]),
    /minimum <= starting <= maximum/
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
  assert.equal(validation.job.errorRows, 2, "error_rows counts unique invalid rows, not individual messages");
  assert.equal(updateCount, 1);

  job = { ...job, user_id: otherUserId };
  await assert.rejects(
    () => service.validateJob(jobId, ownerId, "customer", { mapping: { fields: mappings } }),
    /cannot access/
  );
  job = { ...job, user_id: ownerId };

  await assert.rejects(() => service.generateJob(jobId, ownerId, "customer"), /internal users/);
  assert.equal(updateCount, 1, "paused generation must not update a job or create output files");

  console.log("Variable-data tests passed: CSV parsing, row mapping, placeholder fitting, overflow, and production access gates.");
}

main().catch((error) => {
  console.error("Variable-data tests failed:", error);
  process.exitCode = 1;
});
