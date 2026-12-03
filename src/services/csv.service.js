const { parse } = require("csv-parse/sync");
const env = require("../config/env");
const ApiError = require("../utils/ApiError");

function parseCsv(buffer) {
  let records;
  try {
    records = parse(buffer, {
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
      trim: true,
    });
  } catch (error) {
    throw ApiError.badRequest(`CSV could not be parsed: ${error.message}`);
  }

  if (!records.length) throw ApiError.badRequest("CSV file is empty");

  const rawHeaders = records.shift();
  const headers = rawHeaders.map((header, index) => {
    const value = String(header || "").trim();
    return value || `column_${index + 1}`;
  });

  const seen = new Set();
  for (const header of headers) {
    if (seen.has(header)) throw ApiError.badRequest(`Duplicate CSV column: ${header}`);
    seen.add(header);
  }

  const rows = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const row = {};
    headers.forEach((header, columnIndex) => {
      row[header] = String(record[columnIndex] ?? "").trim();
    });
    const hasValue = Object.values(row).some((value) => value !== "");
    if (hasValue) rows.push(row);
  }

  if (rows.length > env.maxCsvRows) {
    throw ApiError.badRequest(`CSV contains ${rows.length} rows. The maximum is ${env.maxCsvRows}.`);
  }

  return { columns: headers, rows };
}

function validateRows(rows, requiredColumns = [], uniqueColumns = []) {
  const errors = [];

  if (!rows.length) {
    return [{ rowNumber: 0, column: null, message: "CSV contains no data rows" }];
  }

  const availableColumns = new Set(Object.keys(rows[0] || {}));
  for (const column of requiredColumns) {
    if (!availableColumns.has(column)) {
      errors.push({ rowNumber: 0, column, message: `Missing required column: ${column}` });
    }
  }

  const uniqueSeen = Object.fromEntries(uniqueColumns.map((column) => [column, new Map()]));

  rows.forEach((row, index) => {
    const rowNumber = index + 2;

    for (const column of requiredColumns) {
      if (!availableColumns.has(column)) continue;
      if (!row[column]) {
        errors.push({ rowNumber, column, message: `Row ${rowNumber} is missing a value for ${column}` });
      }
    }

    for (const column of uniqueColumns) {
      const value = row[column];
      if (!value) continue;
      if (uniqueSeen[column].has(value)) {
        errors.push({
          rowNumber,
          column,
          message: `Duplicate value "${value}" in ${column}. First seen on row ${uniqueSeen[column].get(value)}.`,
        });
      } else {
        uniqueSeen[column].set(value, rowNumber);
      }
    }
  });

  return errors;
}

module.exports = {
  parseCsv,
  validateRows,
};
