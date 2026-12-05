const { createCanvas, loadImage } = require("@napi-rs/canvas");
const ApiError = require("../utils/ApiError");
const { mmToPixels } = require("../utils/measure");

const MAX_OBJECTS = 500;
const MAX_RENDER_PIXELS = 40000000;
const SUPPORTED_TYPES = new Set(["rect", "circle", "ellipse", "line", "textbox", "i-text", "text", "image"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalidDesign(message, details = {}) {
  throw ApiError.unprocessable(message, details);
}

function numberValue(value, label, { min = -Infinity, max = Infinity } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    invalidDesign(`Invalid ${label} in the saved design`, { field: label });
  }
  return parsed;
}

function validatePrintSpecification(specification) {
  if (!specification || specification.adminConfirmed !== true) {
    invalidDesign("Print specifications require admin confirmation", {
      needsAdminConfirmation: true,
    });
  }

  const spec = {
    widthMm: numberValue(specification.widthMm, "widthMm", { min: 1, max: 2000 }),
    heightMm: numberValue(specification.heightMm, "heightMm", { min: 1, max: 2000 }),
    bleedMm: numberValue(specification.bleedMm, "bleedMm", { min: 0, max: 50 }),
    safeMarginMm: numberValue(specification.safeMarginMm, "safeMarginMm", { min: 0, max: 500 }),
    dpi: numberValue(specification.dpi, "dpi", { min: 72, max: 600 }),
    minImageDpi: numberValue(specification.minImageDpi, "minImageDpi", { min: 36, max: 1200 }),
    trimShape: specification.trimShape,
    cropMarks: specification.cropMarks === true,
    adminConfirmed: true,
  };

  if (!["rectangle", "circle"].includes(spec.trimShape)) {
    invalidDesign("Print specification has an unsupported trim shape", {
      trimShape: specification.trimShape,
    });
  }
  if (spec.trimShape === "circle" && Math.abs(spec.widthMm - spec.heightMm) > 0.1) {
    invalidDesign("Circular print specifications must use equal width and height");
  }
  if (spec.safeMarginMm * 2 >= Math.min(spec.widthMm, spec.heightMm)) {
    invalidDesign("The configured safe margin leaves no printable area inside the trim size");
  }
  if (spec.trimShape === "circle" && spec.cropMarks) {
    invalidDesign("Crop marks are not supported for circular trim shapes");
  }

  return spec;
}

function originFraction(origin, axis) {
  const allowed = axis === "x" ? { left: 0, center: 0.5, right: 1 } : { top: 0, center: 0.5, bottom: 1 };
  if (!Object.prototype.hasOwnProperty.call(allowed, origin)) {
    invalidDesign("The saved design contains an unsupported object origin", { origin });
  }
  return allowed[origin];
}

function objectBounds(object) {
  const type = String(object.type || "").toLowerCase();
  const width = numberValue(object.width ?? (type === "line" ? Math.abs((object.x2 || 0) - (object.x1 || 0)) : undefined), "object.width", {
    min: type === "line" ? 0 : 0.01,
    max: 100000,
  });
  const height = numberValue(object.height ?? (type === "line" ? Math.abs((object.y2 || 0) - (object.y1 || 0)) : undefined), "object.height", {
    min: 0,
    max: 100000,
  });
  const left = numberValue(object.left, "object.left", { min: -100000, max: 100000 });
  const top = numberValue(object.top, "object.top", { min: -100000, max: 100000 });
  const scaleX = numberValue(object.scaleX ?? 1, "object.scaleX", { min: 0.0001, max: 1000 });
  const scaleY = numberValue(object.scaleY ?? 1, "object.scaleY", { min: 0.0001, max: 1000 });
  const strokeWidth =
    object.stroke && object.stroke !== "transparent"
      ? numberValue(object.strokeWidth ?? 1, "object.strokeWidth", { min: 0, max: 1000 })
      : 0;
  const angle = numberValue(object.angle ?? 0, "object.angle", { min: -36000, max: 36000 }) * (Math.PI / 180);
  const originX = originFraction(object.originX ?? "left", "x");
  const originY = originFraction(object.originY ?? "top", "y");
  const xStart = -width * scaleX * originX;
  const yStart = -height * scaleY * originY;
  const corners = [
    [xStart, yStart],
    [xStart + width * scaleX, yStart],
    [xStart, yStart + height * scaleY],
    [xStart + width * scaleX, yStart + height * scaleY],
  ].map(([x, y]) => ({
    x: left + x * Math.cos(angle) - y * Math.sin(angle),
    y: top + x * Math.sin(angle) + y * Math.cos(angle),
  }));
  const strokeMargin =
    strokeWidth > 0
      ? (strokeWidth * Math.max(scaleX, scaleY)) / 2
      : 0;
  return {
    left: Math.min(...corners.map((point) => point.x)) - strokeMargin,
    top: Math.min(...corners.map((point) => point.y)) - strokeMargin,
    right: Math.max(...corners.map((point) => point.x)) + strokeMargin,
    bottom: Math.max(...corners.map((point) => point.y)) + strokeMargin,
    width,
    height,
    scaleX,
    scaleY,
    angle,
    originX,
    originY,
  };
}

function getImageUploadId(object) {
  const sourceId =
    typeof object.src === "string" && object.src.startsWith("dh-upload:")
      ? object.src.slice("dh-upload:".length)
      : null;
  const id = object.assetUploadId || sourceId;
  if (!id || (sourceId && object.assetUploadId && sourceId !== object.assetUploadId)) {
    invalidDesign("An image is missing a valid private upload reference");
  }
  if (!UUID_PATTERN.test(String(id))) invalidDesign("An image contains an invalid private upload reference");
  return String(id);
}

function normalizeColor(color, field) {
  if (color === undefined || color === null || color === "" || color === "transparent") return null;
  if (typeof color !== "string" || color.length > 128) {
    invalidDesign(`Unsupported ${field} in the saved design`);
  }
  return color;
}

function trackedTextWidth(context, text, tracking) {
  const characters = Array.from(text);
  return characters.reduce(
    (width, character, index) =>
      width + context.measureText(character).width + (index ? tracking : 0),
    0
  );
}

function wrapText(context, text, maxWidth, tracking = 0) {
  const lines = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }

    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (trackedTextWidth(context, candidate, tracking) <= maxWidth) {
        line = candidate;
        continue;
      }

      if (line) lines.push(line);
      if (trackedTextWidth(context, word, tracking) <= maxWidth) {
        line = word;
        continue;
      }

      let fragment = "";
      for (const character of Array.from(word)) {
        const next = fragment + character;
        if (fragment && trackedTextWidth(context, next, tracking) > maxWidth) {
          lines.push(fragment);
          fragment = character;
        } else {
          fragment = next;
        }
      }
      line = fragment;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function textFont(fontFamily, fontWeight, fontStyle, fontSize) {
  return `${fontStyle}${fontWeight} ${fontSize}px "${fontFamily}"`;
}

function fitVariableText(context, text, width, height, options) {
  const minimum = numberValue(options.minFontSize, "variable minimum font size", { min: 1, max: 1000 });
  const maximum = numberValue(options.maxFontSize, "variable maximum font size", { min: 1, max: 1000 });
  const starting = numberValue(options.startingFontSize, "variable starting font size", { min: 1, max: 1000 });
  const tracking = numberValue(options.tracking ?? 0, "variable character spacing", { min: -100, max: 100 });
  const lineHeight = numberValue(options.lineHeight ?? 1.16, "object.lineHeight", { min: 0.5, max: 5 });
  if (minimum > maximum || starting < minimum || starting > maximum) {
    invalidDesign("Variable text font sizes must satisfy minimum <= starting <= maximum");
  }

  const layout = (fontSize) => {
    context.font = textFont(options.fontFamily, options.fontWeight, options.fontStyle, fontSize);
    const lines = wrapText(context, text, width, tracking);
    const fits = lines.length * fontSize * lineHeight <= height &&
      lines.every((line) => trackedTextWidth(context, line, tracking) <= width);
    return { lines, fits };
  };

  let low = minimum;
  let high = starting;
  if (!layout(minimum).fits) {
    invalidDesign("CSV value does not fit its design placeholder at the minimum font size", {
      placeholder: options.placeholder || null,
      minimumFontSize: minimum,
    });
  }
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = (low + high) / 2;
    if (layout(candidate).fits) low = candidate;
    else high = candidate;
  }

  const result = layout(low);
  return { fontSize: low, lines: result.lines, tracking, lineHeight: low * lineHeight };
}

function placeholderKeys(text) {
  const keys = [];
  const tokenPattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let match;
  while ((match = tokenPattern.exec(text))) {
    keys.push(match[1].trim().toLowerCase());
  }
  return keys;
}

function validateVariableDataMappings(canvasJson, fields) {
  if (!canvasJson || !Array.isArray(canvasJson.objects)) {
    invalidDesign("Saved design JSON must contain an objects array");
  }
  const fieldKeys = new Set(fields.map((field) => String(field.label).trim().toLowerCase()));
  const designKeys = new Set();
  for (const object of canvasJson.objects) {
    if (!["textbox", "i-text", "text"].includes(String(object?.type || "").toLowerCase())) continue;
    const keys = placeholderKeys(String(object.text || ""));
    if (keys.length > 1 && new Set(keys).size > 1) {
      invalidDesign("Each variable text box must use one placeholder key so its fitting rules are unambiguous");
    }
    keys.forEach((key) => designKeys.add(key));
  }
  const unmapped = [...designKeys].filter((key) => !fieldKeys.has(key));
  const unused = [...fieldKeys].filter((key) => !designKeys.has(key));
  if (unmapped.length || unused.length) {
    invalidDesign("CSV mappings must match every {{placeholder}} in the saved design exactly", {
      unmappedPlaceholders: unmapped,
      mappingsWithoutPlaceholders: unused,
    });
  }
}

function applyVariableDataPlaceholders(canvasJson, fields, rowData) {
  validateVariableDataMappings(canvasJson, fields);
  const mapped = new Map(fields.map((field) => [String(field.label).trim().toLowerCase(), field]));
  const result = JSON.parse(JSON.stringify(canvasJson));
  for (const object of result.objects) {
    if (!["textbox", "i-text", "text"].includes(String(object?.type || "").toLowerCase())) continue;
    const keys = placeholderKeys(String(object.text || ""));
    if (!keys.length) continue;
    const key = keys[0];
    const field = mapped.get(key);
    if (!field) {
      invalidDesign(`No CSV mapping exists for design placeholder "${key}"`, { placeholder: key });
    }
    const value = String(rowData[field.column] ?? "");
    if (field.required && !value.trim()) {
      invalidDesign(`CSV value for required placeholder "${field.label}" is empty`, {
        column: field.column,
        placeholder: field.label,
      });
    }
    const tokenPattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
    object.text = String(object.text).replace(tokenPattern, (token, rawKey) =>
      rawKey.trim().toLowerCase() === key ? value : token
    );
    object.fontSize = field.size;
    object.charSpacing = field.tracking;
    object.variableTextFit = {
      placeholder: field.label,
      minFontSize: field.minFontSize,
      maxFontSize: field.maxFontSize,
      startingFontSize: field.size,
      tracking: field.tracking,
    };
  }
  return result;
}

function validateDesign({ canvasJson, printableArea, specification, assets = new Map() }) {
  const spec = validatePrintSpecification(specification);
  if (!canvasJson || !Array.isArray(canvasJson.objects)) {
    invalidDesign("Saved design JSON must contain an objects array");
  }
  if (canvasJson.clipPath || canvasJson.backgroundImage || canvasJson.overlayImage) {
    invalidDesign("Canvas-level clipping and overlay effects are not supported for production");
  }

  const widthMm = numberValue(printableArea?.widthMm, "printableArea.widthMm", { min: 1, max: 2000 });
  const heightMm = numberValue(printableArea?.heightMm, "printableArea.heightMm", { min: 1, max: 2000 });
  const bleedMm = numberValue(printableArea?.bleedMm, "printableArea.bleedMm", { min: 0, max: 50 });
  const pixelsPerMm = numberValue(printableArea?.pixelsPerMm, "printableArea.pixelsPerMm", { min: 0.01, max: 100 });
  if (Math.abs(bleedMm - spec.bleedMm) > 0.1) {
    invalidDesign("The saved design bleed does not match the admin-confirmed print specification", {
      designBleedMm: bleedMm,
      specificationBleedMm: spec.bleedMm,
    });
  }
  const designTrimShape = printableArea.trimShape === "rect" ? "rectangle" : printableArea.trimShape;
  if (designTrimShape && designTrimShape !== spec.trimShape) {
    invalidDesign("The saved design trim shape does not match the admin-confirmed print specification", {
      designTrimShape,
      specificationTrimShape: spec.trimShape,
    });
  }
  const sourceWidthPx = (widthMm + bleedMm * 2) * pixelsPerMm;
  const sourceHeightPx = (heightMm + bleedMm * 2) * pixelsPerMm;
  const targetWidthPx = Math.round(mmToPixels(spec.widthMm + spec.bleedMm * 2, spec.dpi));
  const targetHeightPx = Math.round(mmToPixels(spec.heightMm + spec.bleedMm * 2, spec.dpi));
  if (targetWidthPx * targetHeightPx > MAX_RENDER_PIXELS) {
    invalidDesign("Configured dimensions and DPI exceed the safe rendering limit", {
      widthPx: targetWidthPx,
      heightPx: targetHeightPx,
      maxPixels: MAX_RENDER_PIXELS,
    });
  }

  const sourceAspect = (widthMm + bleedMm * 2) / (heightMm + bleedMm * 2);
  const targetAspect = (spec.widthMm + spec.bleedMm * 2) / (spec.heightMm + spec.bleedMm * 2);
  if (Math.abs(sourceAspect - targetAspect) / targetAspect > 0.02) {
    invalidDesign("The confirmed print size has a different aspect ratio than the saved design. Update the design before production.", {
      sourceAspect,
      targetAspect,
    });
  }

  const objects = canvasJson.objects.filter(
    (object) => object && object.visible !== false && object.printGuide !== true && object.excludeFromExport !== true
  );
  if (!objects.length) invalidDesign("The saved design contains no printable objects");
  if (objects.length > MAX_OBJECTS) {
    invalidDesign("The saved design contains too many objects for production", {
      maxObjects: MAX_OBJECTS,
    });
  }

  const warnings = [];
  const imageObjects = [];
  const safeLeft = ((spec.bleedMm + spec.safeMarginMm) * spec.dpi) / 25.4 / (targetWidthPx / sourceWidthPx);
  const safeTop = safeLeft;
  const safeRight = safeLeft + (spec.widthMm * spec.dpi) / 25.4 / (targetWidthPx / sourceWidthPx);
  const safeBottom = safeTop + (spec.heightMm * spec.dpi) / 25.4 / (targetHeightPx / sourceHeightPx);

  for (const object of objects) {
    const type = String(object.type || "").toLowerCase();
    if (!SUPPORTED_TYPES.has(type)) {
      invalidDesign(`Unsupported Fabric object type: ${type || "unknown"}`, { objectType: type || null });
    }
    if (
      object.group ||
      object.clipPath ||
      object.shadow ||
      (object.styles && Object.keys(object.styles).length) ||
      (object.globalCompositeOperation && object.globalCompositeOperation !== "source-over")
    ) {
      invalidDesign(`This ${type} object uses effects or grouping that are not supported for production`, {
        objectType: type,
      });
    }

    const bounds = objectBounds(object);
    if (
      bounds.left < -2 ||
      bounds.top < -2 ||
      bounds.right > sourceWidthPx + 2 ||
      bounds.bottom > sourceHeightPx + 2
    ) {
      invalidDesign("A design element extends outside the printable canvas", {
        objectType: type,
        bounds: {
          left: bounds.left,
          top: bounds.top,
          right: bounds.right,
          bottom: bounds.bottom,
        },
      });
    }

    normalizeColor(object.fill, "fill");
    normalizeColor(object.stroke, "stroke");
    if (type === "image") {
      const uploadId = getImageUploadId(object);
      if (!assets.has(uploadId)) {
        invalidDesign("A linked image asset is missing or is not owned by this customer", { uploadId });
      }
      imageObjects.push({ object, uploadId, bounds });
    }

    if (["textbox", "i-text", "text"].includes(type)) {
      if (typeof object.text !== "string" || !object.text.trim()) {
        invalidDesign("A text object is missing printable text");
      }
    }
    if (
      bounds.left < safeLeft ||
      bounds.top < safeTop ||
      bounds.right > safeRight ||
      bounds.bottom > safeBottom
    ) {
      warnings.push(`A ${type} element extends outside the configured safe margin.`);
    }
  }

  const widthScale = targetWidthPx / sourceWidthPx;
  const heightScale = targetHeightPx / sourceHeightPx;
  const scaleDifference = Math.abs(widthScale - heightScale) / Math.max(widthScale, heightScale);
  if (scaleDifference > 0.02) {
    invalidDesign("The configured output would distort the saved design", { widthScale, heightScale });
  }

  if (printableArea.approximate === true) {
    warnings.push("The design was created using estimated product dimensions; an administrator must review its fit.");
  }

  return {
    specification: spec,
    source: { widthMm, heightMm, bleedMm, pixelsPerMm, sourceWidthPx, sourceHeightPx },
    output: { widthPx: targetWidthPx, heightPx: targetHeightPx, widthScale, heightScale },
    objects,
    imageObjects,
    warnings: [...new Set(warnings)],
  };
}

function applyObjectTransform(context, object, bounds) {
  context.translate(Number(object.left) || 0, Number(object.top) || 0);
  context.rotate(bounds.angle);
  context.scale(
    bounds.scaleX * (object.flipX ? -1 : 1),
    bounds.scaleY * (object.flipY ? -1 : 1)
  );
  context.translate(-bounds.width * bounds.originX, -bounds.height * bounds.originY);
}

function drawShape(context, object, bounds, type) {
  const fill = normalizeColor(object.fill, "fill");
  const stroke = normalizeColor(object.stroke, "stroke");
  const strokeWidth = numberValue(object.strokeWidth ?? 1, "object.strokeWidth", { min: 0, max: 1000 });
  const width = bounds.width;
  const height = bounds.height;

  context.beginPath();
  if (type === "rect") {
    const radius = Math.max(0, Math.min(Number(object.rx) || 0, Number(object.ry) || 0, width / 2, height / 2));
    if (radius && typeof context.roundRect === "function") {
      context.roundRect(0, 0, width, height, radius);
    } else {
      context.rect(0, 0, width, height);
    }
  } else if (type === "circle" || type === "ellipse") {
    context.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  } else {
    context.moveTo(0, 0);
    context.lineTo(width, height);
  }

  if (fill) {
    context.fillStyle = fill;
    context.fill();
  }
  if (stroke && strokeWidth > 0) {
    context.strokeStyle = stroke;
    context.lineWidth = strokeWidth;
    context.lineCap = object.strokeLineCap || "butt";
    context.lineJoin = object.strokeLineJoin || "miter";
    context.setLineDash(Array.isArray(object.strokeDashArray) ? object.strokeDashArray : []);
    context.stroke();
    context.setLineDash([]);
  }
}

function drawText(context, object, bounds) {
  const width = bounds.width;
  const height = bounds.height;
  let fontSize = numberValue(object.fontSize ?? 16, "object.fontSize", { min: 1, max: 1000 });
  const fontFamily = String(object.fontFamily || "sans-serif")
    .split(",")[0]
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim() || "sans-serif";
  const fontWeight = String(object.fontWeight || "400").replace(/[^a-zA-Z0-9]/g, "") || "400";
  const fontStyle = object.fontStyle === "italic" ? "italic " : "";
  context.font = textFont(fontFamily, fontWeight, fontStyle, fontSize);
  context.textBaseline = "top";
  context.textAlign = ["left", "center", "right"].includes(object.textAlign) ? object.textAlign : "left";
  const fill = normalizeColor(object.fill, "text fill") || "#000000";
  const lineHeight = fontSize * numberValue(object.lineHeight ?? 1.16, "object.lineHeight", { min: 0.5, max: 5 });
  const fit = object.variableTextFit
    ? fitVariableText(context, object.text, width, height, {
        ...object.variableTextFit,
        fontFamily,
        fontWeight,
        fontStyle,
        lineHeight: object.lineHeight,
      })
    : null;
  if (fit) fontSize = fit.fontSize;
  context.font = textFont(fontFamily, fontWeight, fontStyle, fontSize);
  const effectiveLineHeight = fit?.lineHeight ?? lineHeight;
  const tracking = fit?.tracking ?? 0;
  const lines = fit?.lines ?? wrapText(context, object.text, width);
  context.save();
  context.beginPath();
  context.rect(0, 0, width, height);
  context.clip();
  context.fillStyle = fill;
  lines.forEach((line, index) => drawTrackedText(context, line, width, index * effectiveLineHeight, tracking));
  context.restore();

  const stroke = normalizeColor(object.stroke, "text stroke");
  if (stroke && Number(object.strokeWidth) > 0) {
    context.strokeStyle = stroke;
    context.lineWidth = Number(object.strokeWidth);
    lines.forEach((line, index) =>
      drawTrackedText(context, line, width, index * effectiveLineHeight, tracking, true)
    );
  }
}

function drawTrackedText(context, text, width, y, tracking, stroke = false) {
  const textWidth = trackedTextWidth(context, text, tracking);
  const alignment = context.textAlign;
  let x = alignment === "center" ? (width - textWidth) / 2 : alignment === "right" ? width - textWidth : 0;
  context.textAlign = "left";
  const draw = stroke ? context.strokeText.bind(context) : context.fillText.bind(context);
  for (const character of Array.from(text)) {
    draw(character, x, y);
    x += context.measureText(character).width + tracking;
  }
  context.textAlign = alignment;
}

function withPngResolution(buffer, dpi) {
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  const typeAndData = Buffer.alloc(13);
  typeAndData.write("pHYs", 0, 4, "ascii");
  typeAndData.writeUInt32BE(pixelsPerMeter, 4);
  typeAndData.writeUInt32BE(pixelsPerMeter, 8);
  typeAndData.writeUInt8(1, 12);

  const crcTable = withPngResolution.crcTable || (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let value = n;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[n] = value >>> 0;
    }
    return table;
  })();
  withPngResolution.crcTable = crcTable;
  let crc = 0xffffffff;
  for (const byte of typeAndData) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const chunk = Buffer.alloc(21);
  chunk.writeUInt32BE(9, 0);
  typeAndData.copy(chunk, 4);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 17);

  const ihdrLength = buffer.readUInt32BE(8);
  const insertAt = 8 + 4 + 4 + ihdrLength + 4;
  return Buffer.concat([buffer.subarray(0, insertAt), chunk, buffer.subarray(insertAt)]);
}

async function buildDesignProductionPng({ canvasJson, printableArea, specification, assets = new Map() }) {
  const validated = validateDesign({ canvasJson, printableArea, specification, assets });
  const { output, specification: spec, source, objects, imageObjects } = validated;
  const imageCache = new Map();
  const imageResolutions = [];

  for (const entry of imageObjects) {
    if (imageCache.has(entry.uploadId)) continue;
    const asset = assets.get(entry.uploadId);
    try {
      imageCache.set(entry.uploadId, await loadImage(asset.buffer));
    } catch (error) {
      invalidDesign("A linked image asset could not be decoded", {
        uploadId: entry.uploadId,
        reason: error.message,
      });
    }
  }

  for (const { object, uploadId, bounds } of imageObjects) {
    const image = imageCache.get(uploadId);
    const effectiveDpi = Math.min(
      (image.width * spec.dpi) / (bounds.width * bounds.scaleX * output.widthScale),
      (image.height * spec.dpi) / (bounds.height * bounds.scaleY * output.heightScale)
    );
    imageResolutions.push({ uploadId, effectiveDpi: Math.round(effectiveDpi) });
  }

  const resolutionWarnings = imageResolutions
    .filter((image) => image.effectiveDpi < spec.minImageDpi)
    .map((image) => `Image ${image.uploadId} has ${image.effectiveDpi} effective DPI; ${spec.minImageDpi} DPI is required.`);
  const warnings = [...new Set([...validated.warnings, ...resolutionWarnings])];

  const canvas = createCanvas(output.widthPx, output.heightPx);
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.scale(output.widthScale, output.heightScale);

  if (spec.trimShape === "circle") {
    context.beginPath();
    context.ellipse(source.sourceWidthPx / 2, source.sourceHeightPx / 2, source.sourceWidthPx / 2, source.sourceHeightPx / 2, 0, 0, Math.PI * 2);
    context.clip();
  }
  context.fillStyle =
    normalizeColor(canvasJson.background ?? canvasJson.backgroundColor, "canvas background") ||
    "#ffffff";
  context.fillRect(0, 0, source.sourceWidthPx, source.sourceHeightPx);

  for (const object of objects) {
    const type = String(object.type).toLowerCase();
    const bounds = objectBounds(object);
    context.save();
    context.globalAlpha = numberValue(object.opacity ?? 1, "object.opacity", { min: 0, max: 1 });
    applyObjectTransform(context, object, bounds);

    if (type === "image") {
      const uploadId = getImageUploadId(object);
      const image = imageCache.get(uploadId);
      context.drawImage(image, 0, 0, bounds.width, bounds.height);
    } else if (["textbox", "i-text", "text"].includes(type)) {
      drawText(context, object, bounds);
    } else {
      drawShape(context, object, bounds, type);
    }
    context.restore();
  }

  const buffer = withPngResolution(canvas.toBuffer("image/png"), spec.dpi);
  return {
    buffer,
    widthPx: output.widthPx,
    heightPx: output.heightPx,
    dpi: spec.dpi,
    warnings,
    imageResolutions,
    specification: spec,
  };
}

module.exports = {
  MAX_OBJECTS,
  MAX_RENDER_PIXELS,
  validatePrintSpecification,
  validateDesign,
  getImageUploadId,
  validateVariableDataMappings,
  applyVariableDataPlaceholders,
  fitVariableText,
  buildDesignProductionPng,
};
