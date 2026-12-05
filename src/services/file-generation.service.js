const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const { PNG } = require("pngjs");
const env = require("../config/env");
const { mmToPoints, mmToPixels } = require("../utils/measure");
const { validatePrintSpecification } = require("./design-renderer.service");

function safeText(value) {
  return String(value ?? "").replace(/[^\x20-\x7E]/g, "?");
}

function wrapText(text, font, size, maxWidth) {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

async function drawArtwork(page, doc, artworkBuffer, artworkMimeType, box) {
  if (!artworkBuffer || !artworkBuffer.length) return false;

  try {
    if (artworkBuffer.subarray(0, 5).toString("ascii") === "%PDF-") {
      const embeddedPages = await doc.embedPdf(artworkBuffer, [0]);
      const embedded = embeddedPages[0];
      if (!embedded) return false;
      page.drawPage(embedded, {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
      return true;
    }

    if (artworkMimeType === "image/png" || artworkBuffer[0] === 0x89) {
      const image = await doc.embedPng(artworkBuffer);
      const scale = Math.min(box.width / image.width, box.height / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, {
        x: box.x + (box.width - width) / 2,
        y: box.y + (box.height - height) / 2,
        width,
        height,
      });
      return true;
    }

    if (artworkMimeType === "image/jpeg" || artworkBuffer[0] === 0xff) {
      const image = await doc.embedJpg(artworkBuffer);
      const scale = Math.min(box.width / image.width, box.height / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, {
        x: box.x + (box.width - width) / 2,
        y: box.y + (box.height - height) / 2,
        width,
        height,
      });
      return true;
    }
  } catch (error) {
    console.error("Artwork embedding skipped:", error.message);
  }

  return false;
}

async function buildProductionPdf({
  widthMm,
  heightMm,
  bleedMm = 0,
  title = "Print production file",
  lines = [],
  artworkBuffer = null,
  artworkMimeType = null,
}) {
  const width = Math.max(Number(widthMm) || 100, 1);
  const height = Math.max(Number(heightMm) || 100, 1);
  const bleed = Math.max(Number(bleedMm) || 0, 0);
  const doc = await PDFDocument.create();
  doc.setTitle(safeText(title));
  doc.setProducer("Digital Heroes Production Engine");
  doc.setCreator("digital-heroes-web-to-print-backend");

  const pageWidth = mmToPoints(width + bleed * 2);
  const pageHeight = mmToPoints(height + bleed * 2);
  const page = doc.addPage([pageWidth, pageHeight]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: rgb(1, 1, 1),
  });

  const bleedPt = mmToPoints(bleed);
  const trimWidth = mmToPoints(width);
  const trimHeight = mmToPoints(height);

  const embedded = await drawArtwork(page, doc, artworkBuffer, artworkMimeType, {
    x: bleedPt,
    y: bleedPt,
    width: trimWidth,
    height: trimHeight,
  });

  page.drawRectangle({
    x: bleedPt,
    y: bleedPt,
    width: trimWidth,
    height: trimHeight,
    borderColor: rgb(0.75, 0.75, 0.75),
    borderWidth: 0.5,
  });

  if (!embedded) {
    let cursorY = pageHeight - bleedPt - 24;
    page.drawText(safeText(title), {
      x: bleedPt + 12,
      y: cursorY,
      size: 12,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.1),
    });
    cursorY -= 20;

    for (const line of lines) {
      if (cursorY < bleedPt + 20) break;
      page.drawText(safeText(line), {
        x: bleedPt + 12,
        y: cursorY,
        size: 9,
        font,
        color: rgb(0.25, 0.25, 0.25),
      });
      cursorY -= 14;
    }
  }

  if (bleed > 0) {
    const markLength = Math.min(mmToPoints(3), bleedPt * 0.8);
    const markColor = rgb(0, 0.55, 0.75);
    const corners = [
      [bleedPt, bleedPt],
      [bleedPt + trimWidth, bleedPt],
      [bleedPt, bleedPt + trimHeight],
      [bleedPt + trimWidth, bleedPt + trimHeight],
    ];
    for (const [x, y] of corners) {
      page.drawLine({ start: { x, y }, end: { x: x + markLength, y }, thickness: 0.4, color: markColor });
      page.drawLine({ start: { x, y }, end: { x, y: y + markLength }, thickness: 0.4, color: markColor });
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

async function buildDesignProductionPdf({ pngBuffer, specification, title = "Print production file" }) {
  const printSpec = validatePrintSpecification(specification);
  const { widthMm, heightMm, bleedMm, dpi, minImageDpi, cropMarks, trimShape } = printSpec;
  const cropMarginMm = cropMarks ? 5 : 0;
  const trimWidth = mmToPoints(widthMm);
  const trimHeight = mmToPoints(heightMm);
  const bleed = mmToPoints(bleedMm);
  const cropMargin = mmToPoints(cropMarginMm);
  const fullWidth = trimWidth + bleed * 2;
  const fullHeight = trimHeight + bleed * 2;
  const pageWidth = fullWidth + cropMargin * 2;
  const pageHeight = fullHeight + cropMargin * 2;

  const doc = await PDFDocument.create();
  doc.setTitle(safeText(title));
  doc.setSubject(
    `Trim ${widthMm} x ${heightMm} mm; bleed ${bleedMm} mm; resolution ${dpi} DPI; minimum image resolution ${minImageDpi} DPI`
  );
  doc.setKeywords([
    "web-to-print",
    `trim-width-mm:${widthMm}`,
    `trim-height-mm:${heightMm}`,
    `bleed-mm:${bleedMm}`,
    `resolution-dpi:${dpi}`,
    `minimum-image-dpi:${minImageDpi}`,
    `trim-shape:${trimShape}`,
    `crop-marks:${cropMarks}`,
  ]);
  doc.setProducer("Digital Heroes Production Engine");
  doc.setCreator("digital-heroes-web-to-print-backend");
  const page = doc.addPage([pageWidth, pageHeight]);
  const image = await doc.embedPng(pngBuffer);
  page.drawImage(image, {
    x: cropMargin,
    y: cropMargin,
    width: fullWidth,
    height: fullHeight,
  });
  page.setBleedBox(cropMargin, cropMargin, fullWidth, fullHeight);
  page.setTrimBox(cropMargin + bleed, cropMargin + bleed, trimWidth, trimHeight);
  page.setArtBox(cropMargin + bleed, cropMargin + bleed, trimWidth, trimHeight);

  if (cropMarks) {
    const trimLeft = cropMargin + bleed;
    const trimBottom = cropMargin + bleed;
    const trimRight = trimLeft + trimWidth;
    const trimTop = trimBottom + trimHeight;
    const markEnd = mmToPoints(3);
    const color = rgb(0, 0, 0);
    const thickness = 0.35;

    for (const x of [trimLeft, trimRight]) {
      page.drawLine({ start: { x, y: 0 }, end: { x, y: markEnd }, thickness, color });
      page.drawLine({
        start: { x, y: pageHeight - markEnd },
        end: { x, y: pageHeight },
        thickness,
        color,
      });
    }
    for (const y of [trimBottom, trimTop]) {
      page.drawLine({ start: { x: 0, y }, end: { x: markEnd, y }, thickness, color });
      page.drawLine({
        start: { x: pageWidth - markEnd, y },
        end: { x: pageWidth, y },
        thickness,
        color,
      });
    }
  }

  return Buffer.from(await doc.save());
}

function getEffectivePixels(widthMm, heightMm, dpi) {
  const rawWidth = mmToPixels(widthMm, dpi);
  const rawHeight = mmToPixels(heightMm, dpi);
  const maxPixels = 40000000;
  const total = rawWidth * rawHeight;
  if (total <= maxPixels) return { width: rawWidth, height: rawHeight, dpi };
  const scale = Math.sqrt(maxPixels / total);
  return {
    width: Math.max(Math.round(rawWidth * scale), 1),
    height: Math.max(Math.round(rawHeight * scale), 1),
    dpi: Math.max(Math.round(dpi * scale), 72),
  };
}

function buildProductionPng({ widthMm, heightMm, bleedMm = 0, dpi = env.printDpi }) {
  const width = Math.max(Number(widthMm) || 100, 1);
  const height = Math.max(Number(heightMm) || 100, 1);
  const bleed = Math.max(Number(bleedMm) || 0, 0);
  const effective = getEffectivePixels(width + bleed * 2, height + bleed * 2, dpi);
  const png = new PNG({ width: effective.width, height: effective.height });

  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const index = (png.width * y + x) << 2;
      const nearEdge =
        x < 2 || y < 2 || x >= png.width - 2 || y >= png.height - 2;
      png.data[index] = nearEdge ? 210 : 255;
      png.data[index + 1] = nearEdge ? 235 : 255;
      png.data[index + 2] = nearEdge ? 245 : 255;
      png.data[index + 3] = 255;
    }
  }

  return {
    buffer: PNG.sync.write(png),
    widthPx: effective.width,
    heightPx: effective.height,
    dpi: effective.dpi,
  };
}

async function buildVariableDataPdf({ widthMm, heightMm, title, fields = [] }) {
  const width = Math.max(Number(widthMm) || 100, 1);
  const height = Math.max(Number(heightMm) || 100, 1);
  const doc = await PDFDocument.create();
  const page = doc.addPage([mmToPoints(width), mmToPoints(height)]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  page.drawRectangle({
    x: 0,
    y: 0,
    width: mmToPoints(width),
    height: mmToPoints(height),
    color: rgb(1, 1, 1),
  });

  let cursorY = mmToPoints(height) - 20;
  const maxWidth = mmToPoints(width) - 24;

  if (title) {
    page.drawText(safeText(title), {
      x: 12,
      y: cursorY,
      size: 14,
      font: boldFont,
      color: rgb(0.08, 0.08, 0.08),
    });
    cursorY -= 24;
  }

  for (const field of fields) {
    const label = field.label ? `${field.label}: ` : "";
    const value = safeText(field.value);
    const size = Number(field.size) || 11;
    const lines = wrapText(`${label}${value}`, font, size, maxWidth);
    for (const line of lines) {
      if (cursorY < 16) break;
      page.drawText(line, { x: 12, y: cursorY, size, font, color: rgb(0.15, 0.15, 0.15) });
      cursorY -= size + 4;
    }
    cursorY -= 4;
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

module.exports = {
  buildProductionPdf,
  buildDesignProductionPdf,
  buildProductionPng,
  buildVariableDataPdf,
  wrapText,
  safeText,
};
