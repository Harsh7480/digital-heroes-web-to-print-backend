const { parse } = require("csv-parse/sync");
const { TextDecoder } = require("node:util");
const env = require("../config/env");
const ApiError = require("../utils/ApiError");

function parseCsv(buffer) {
  let records;
  try {
    if (buffer.includes(0)) throw new Error("CSV contains binary data");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    records = parse(text, {
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
      trim: true,
      info: true,
    });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw ApiError.badRequest("CSV must be valid UTF-8 text");
    }
    throw ApiError.badRequest(`CSV could not be parsed: ${error.message}`);
  }

  if (!records.length) throw ApiError.badRequest("CSV file is empty");

  const rawHeaders = records.shift()?.record;
  if (!rawHeaders) throw ApiError.badRequest("CSV file is empty");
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
  const rowNumbers = [];
  const errors = [];
  for (let index = 0; index < records.length; index += 1) {
    const { record, info } = records[index];
    const rowNumber = info.lines;
    if (record.length !== headers.length) {
      errors.push({
        rowNumber,
        column: null,
        stage: "csv_parse",
        message: `Row ${rowNumber} has ${record.length} values; expected ${headers.length}.`,
      });
    }
    const row = {};
    headers.forEach((header, columnIndex) => {
      row[header] = String(record[columnIndex] ?? "").trim();
    });
    const hasValue = Object.values(row).some((value) => value !== "");
    if (hasValue) {
      rows.push(row);
      rowNumbers.push(rowNumber);
    }
  }

  if (rows.length > env.maxCsvRows) {
    throw ApiError.badRequest(`CSV contains ${rows.length} rows. The maximum is ${env.maxCsvRows}.`);
  }

  return { columns: headers, rows, rowNumbers, errors };
}

function validateRows(rows, requiredColumns = [], uniqueColumns = [], rowNumbers = []) {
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
    const rowNumber = rowNumbers[index] ?? index + 2;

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
