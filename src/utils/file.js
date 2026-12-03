const fs = require("fs");
const path = require("path");

function sanitizeFileName(name, fallback = "file") {
  const base = path.basename(String(name || fallback));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-");
  return cleaned || fallback;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveInside(baseDir, relativePath) {
  const base = path.resolve(baseDir);
  const target = path.resolve(base, relativePath);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    throw new Error("Resolved path escapes the storage directory");
  }
  return target;
}

async function removeFile(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

module.exports = {
  sanitizeFileName,
  ensureDir,
  resolveInside,
  removeFile,
};
