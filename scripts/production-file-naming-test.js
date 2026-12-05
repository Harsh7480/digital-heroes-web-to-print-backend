const assert = require("node:assert/strict");
const { buildProductionFileNaming } = require("../src/services/production-file-naming.service");

const order = {
  id: "00000000-0000-4000-8000-000000000001",
  order_number: "DH/2026 #07",
};
const item = {
  id: "00000000-0000-4000-8000-000000000002",
  product_slug: "Race numbers/MTB #1",
};
const generationId = "00000000-0000-4000-8000-000000000003";
const secondGenerationId = "00000000-0000-4000-8000-000000000004";
const date = new Date("2026-03-05T23:59:59-05:00");

function main() {
  const normalPdf = buildProductionFileNaming({
    order,
    item,
    generationId,
    fileType: "pdf",
    date,
  });
  const normalPng = buildProductionFileNaming({
    order,
    item,
    generationId,
    fileType: "png",
    date,
  });
  assert.equal(
    normalPdf.fileName,
    `DH-2026-07_Race-numbers-MTB-1_2026-03-06_item-${item.id}_gen-${generationId}_pdf.pdf`
  );
  assert.equal(normalPdf.folder, "DH-2026-07/Race-numbers-MTB-1/2026-03-06");
  assert.notEqual(normalPdf.fileName, normalPng.fileName, "PDF and PNG outputs need distinct names");
  assert.equal(normalPdf.fileName.includes("/"), false);
  assert.equal(normalPdf.fileName.includes("\\"), false);
  assert.match(normalPdf.fileName, /^[a-zA-Z0-9._-]+$/);

  const duplicateRowPdf = buildProductionFileNaming({
    order,
    item,
    generationId,
    fileType: "pdf",
    rowNumber: 2,
    date,
  });
  const sameValueDifferentRowPdf = buildProductionFileNaming({
    order,
    item,
    generationId,
    fileType: "pdf",
    rowNumber: 3,
    date,
  });
  const duplicateRowPng = buildProductionFileNaming({
    order,
    item,
    generationId,
    fileType: "png",
    rowNumber: 2,
    date,
  });
  const regeneratedRowPdf = buildProductionFileNaming({
    order,
    item,
    generationId: secondGenerationId,
    fileType: "pdf",
    rowNumber: 2,
    date,
  });
  const csvNames = [
    duplicateRowPdf.fileName,
    sameValueDifferentRowPdf.fileName,
    duplicateRowPng.fileName,
    regeneratedRowPdf.fileName,
  ];
  assert.equal(new Set(csvNames).size, csvNames.length);
  assert.match(duplicateRowPdf.fileName, /_row-0002_pdf\.pdf$/);
  assert.match(sameValueDifferentRowPdf.fileName, /_row-0003_pdf\.pdf$/);
  assert.match(duplicateRowPng.fileName, /_row-0002_png\.png$/);
  assert.equal(duplicateRowPdf.fileName.split("_").slice(0, 3).join("_"), normalPdf.fileName.split("_").slice(0, 3).join("_"));

  const longName = buildProductionFileNaming({
    order: { order_number: `${"O".repeat(300)}/#1` },
    item: { id: item.id, product_slug: "P".repeat(300) },
    generationId,
    fileType: "pdf",
    date,
  });
  assert.ok(longName.fileName.length < 255, "Storage filenames must remain within common filesystem limits");
  assert.equal(longName.fileName.includes("/"), false);
  assert.equal(longName.folder.split("/").length, 3);
  assert.throws(
    () => buildProductionFileNaming({ order, item, generationId, fileType: "svg", date }),
    /PDF or PNG/
  );
  assert.throws(
    () => buildProductionFileNaming({ order, item, generationId, fileType: "pdf", rowNumber: 0, date }),
    /positive integer/
  );

  console.log("Production file naming tests passed: PRD segments, safety, date, uniqueness, CSV rows and output formats.");
}

main();
