const path = require("path");
const ApiError = require("./ApiError");

const ALLOWED_EXTENSIONS = new Set([".pdf", ".svg", ".ai", ".png", ".jpg", ".jpeg"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/postscript",
  "application/illustrator",
  "image/svg+xml",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "application/octet-stream",
]);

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
  const start = buffer.subarray(0, 4096).toString("utf8").trim().toLowerCase();
  return start.includes("<svg") || start.startsWith("<?xml") && start.includes("<svg");
}

function validateUploadFile(file, allowedKinds = ["pdf", "svg", "ai", "png"]) {
  if (!file || !file.buffer) {
    throw ApiError.badRequest("No file was uploaded");
  }

  const ext = extensionOf(file.originalname);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw ApiError.badRequest(`Unsupported file extension: ${ext || "unknown"}`);
  }

  if (file.mimetype && !ALLOWED_MIME_TYPES.has(String(file.mimetype).toLowerCase())) {
    throw ApiError.badRequest(`Unsupported file type: ${file.mimetype}`);
  }

  const kind = ext === ".jpeg" ? "jpg" : ext.replace(".", "");
  if (!allowedKinds.includes(kind)) {
    throw ApiError.badRequest(`This endpoint does not accept ${kind.toUpperCase()} files`);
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

  return { extension: ext, kind };
}

module.exports = {
  validateUploadFile,
  extensionOf,
  ALLOWED_EXTENSIONS,
  ALLOWED_MIME_TYPES,
};
