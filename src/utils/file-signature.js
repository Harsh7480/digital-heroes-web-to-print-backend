const path = require("path");
const ApiError = require("./ApiError");

const MIME_TYPES = {
  pdf: ["application/pdf"],
  svg: ["image/svg+xml"],
  ai: ["application/pdf", "application/postscript", "application/illustrator"],
  png: ["image/png"],
  jpg: ["image/jpeg", "image/jpg"],
};
const ALLOWED_EXTENSIONS = new Set([".pdf", ".svg", ".ai", ".png", ".jpg", ".jpeg"]);
const ALLOWED_MIME_TYPES = new Set(Object.values(MIME_TYPES).flat());

function extensionOf(filename) {
  return path.extname(String(filename || "")).toLowerCase();
}

function startsWith(buffer, bytes) {
  if (!buffer || buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function isPdf(buffer) {
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

function isPng(buffer) {
  return startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}

function isJpeg(buffer) {
  return startsWith(buffer, [0xff, 0xd8, 0xff]);
}

function isPostScript(buffer) {
  return buffer.subarray(0, 11).toString("ascii").startsWith("%!PS-Adobe");
}

function isSvg(buffer) {
  const source = buffer.toString("utf8");
  const start = source
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^<\?xml[^>]*>\s*/i, "")
    .replace(/^(?:<!--[\s\S]*?-->\s*)+/, "");

  if (!/^<svg(?:\s|>)/i.test(start)) return false;
  if (!/<\/svg\s*>/i.test(source) && !/<svg\b[^>]*\/\s*>/i.test(start)) return false;
  if (/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|iframe|object|embed)\b/i.test(source)) return false;
  if (/\son[a-z]+\s*=/i.test(source)) return false;
  if (/javascript\s*:|@import|url\(\s*['"]?\s*(?:https?:|\/\/|data:)/i.test(source)) {
    return false;
  }
  if (/\b(?:href|src)\s*=\s*['"]\s*(?:https?:|\/\/|data:)/i.test(source)) {
    return false;
  }
  return true;
}

function validateUploadFile(file, allowedKinds = ["pdf", "svg", "ai", "png", "jpg"]) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw ApiError.badRequest("No file was uploaded");
  }

  const ext = extensionOf(file.originalname);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw ApiError.badRequest(`Unsupported file extension: ${ext || "unknown"}`);
  }

  const kind = ext === ".jpeg" ? "jpg" : ext.replace(".", "");
  if (!allowedKinds.includes(kind)) {
    throw ApiError.badRequest(`This endpoint does not accept ${kind.toUpperCase()} files`);
  }

  const claimedMimeType = String(file.mimetype || "").toLowerCase().split(";")[0].trim();
  if (!ALLOWED_MIME_TYPES.has(claimedMimeType) || !MIME_TYPES[kind].includes(claimedMimeType)) {
    throw ApiError.badRequest(`File type does not match ${ext}`);
  }

  const buffer = file.buffer;
  let contentValid = false;

  if (kind === "pdf") contentValid = isPdf(buffer);
  else if (kind === "png") contentValid = isPng(buffer);
  else if (kind === "jpg") contentValid = isJpeg(buffer);
  else if (kind === "svg") contentValid = isSvg(buffer);
  else if (kind === "ai") contentValid = isPdf(buffer) || isPostScript(buffer);

  if (!contentValid) {
    throw ApiError.badRequest("File content does not match its extension. Upload a valid file.");
  }

  const mimeType = kind === "ai" && isPdf(buffer)
    ? "application/pdf"
    : kind === "ai"
      ? "application/postscript"
      : kind === "jpg"
        ? "image/jpeg"
        : MIME_TYPES[kind][0];
  return { extension: ext, kind, mimeType };
}

module.exports = {
  validateUploadFile,
  extensionOf,
  ALLOWED_EXTENSIONS,
  ALLOWED_MIME_TYPES,
};
