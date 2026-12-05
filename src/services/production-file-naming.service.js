const crypto = require("node:crypto");

const MAX_IDENTIFIER_LENGTH = 64;

function safeSegment(value, fallback) {
  const raw = String(value ?? "").trim();
  let segment = raw
    .replace(/[\\/]+/g, "-")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");

  if (!segment) segment = fallback;
  if (segment.length > MAX_IDENTIFIER_LENGTH) {
    const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 8);
    segment = `${segment.slice(0, MAX_IDENTIFIER_LENGTH - hash.length - 1)}-${hash}`;
  }
  return segment;
}

function formatOutputDate(date) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) throw new TypeError("Production output date must be valid");
  return value.toISOString().slice(0, 10);
}

function buildProductionFileNaming({
  order,
  item,
  generationId,
  fileType,
  rowNumber,
  date = new Date(),
}) {
  const format = String(fileType || "").toLowerCase();
  if (!["pdf", "png"].includes(format)) {
    throw new TypeError("Production output type must be PDF or PNG");
  }
  if (!order || !item || !item.id || !generationId) {
    throw new TypeError("Production output naming requires an order, item, and generation ID");
  }
  if (rowNumber !== undefined && (!Number.isInteger(rowNumber) || rowNumber < 1)) {
    throw new TypeError("CSV output row number must be a positive integer");
  }

  const orderId = safeSegment(order.order_number || order.id, "order");
  const productType = safeSegment(item.product_slug || item.product_name, "print-product");
  const outputDate = formatOutputDate(date);
  const outputParts = [
    `item-${safeSegment(item.id, "item")}`,
    `gen-${safeSegment(generationId, "generation")}`,
  ];
  if (rowNumber !== undefined) {
    outputParts.push(`row-${String(rowNumber).padStart(4, "0")}`);
  }
  outputParts.push(format);

  const fileName = `${orderId}_${productType}_${outputDate}_${outputParts.join("_")}.${format}`;
  return {
    fileName,
    folder: `${orderId}/${productType}/${outputDate}`,
    date: outputDate,
  };
}

module.exports = { buildProductionFileNaming };
