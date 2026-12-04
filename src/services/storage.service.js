const fs = require("fs");
const path = require("path");
const env = require("../config/env");
const { isConfigured, getSupabase } = require("../config/supabase");
const { ensureDir, resolveInside, sanitizeFileName } = require("../utils/file");

const CATEGORY_DIRS = {
  uploads: env.uploadDir,
  production: env.productionFileDir,
  "variable-data": env.variableDataDir,
};

function useSupabase() {
  return env.fileStorageDriver === "supabase" && isConfigured();
}

function rootFor(category) {
  const dir = CATEGORY_DIRS[category] || env.uploadDir;
  return path.resolve(process.cwd(), dir);
}

function normalizeRelativePath(folder, fileName) {
  const safeFolder = String(folder || "")
    .split(/[\\/]+/)
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
  const safeName = sanitizeFileName(fileName);
  return safeFolder ? `${safeFolder}/${safeName}` : safeName;
}

async function saveBuffer({ category, folder, fileName, buffer, mimeType }) {
  const relativePath = normalizeRelativePath(folder, fileName);

  if (useSupabase()) {
    const storagePath = `${category}/${relativePath}`;
    const supabase = getSupabase();
    const { error } = await supabase.storage
      .from(env.supabaseStorageBucket)
      .upload(storagePath, buffer, { contentType: mimeType, upsert: false });

    if (error) throw new Error(`Supabase upload failed: ${error.message}`);

    return {
      provider: "supabase",
      storagePath,
      sizeBytes: buffer.length,
      absolutePath: null,
    };
  }

  const absolutePath = resolveInside(rootFor(category), relativePath);
  ensureDir(path.dirname(absolutePath));
  await fs.promises.writeFile(absolutePath, buffer);

  return {
    provider: "local",
    storagePath: relativePath,
    sizeBytes: buffer.length,
    absolutePath,
  };
}

async function createDownloadUrl({ provider, storagePath, expiresIn = 300 }) {
  if (provider !== "supabase") return null;
  const supabase = getSupabase();
  const { data, error } = await supabase.storage
    .from(env.supabaseStorageBucket)
    .createSignedUrl(storagePath, expiresIn);
  if (error) return null;
  return data?.signedUrl || null;
}

function getAbsolutePath({ category, storagePath }) {
  return resolveInside(rootFor(category), storagePath);
}

async function readStoredFile({ provider, category, storagePath }) {
  if (provider === "supabase") {
    const supabase = getSupabase();
    const { data, error } = await supabase.storage.from(env.supabaseStorageBucket).download(storagePath);
    if (error) throw new Error(`Supabase download failed: ${error.message}`);
    return Buffer.from(await data.arrayBuffer());
  }
  const absolutePath = getAbsolutePath({ category, storagePath });
  return fs.promises.readFile(absolutePath);
}

async function deleteStoredFile({ provider, category, storagePath }) {
  if (provider === "supabase") {
    const supabase = getSupabase();
    const { error } = await supabase.storage.from(env.supabaseStorageBucket).remove([storagePath]);
    if (error) throw new Error(`Supabase file deletion failed: ${error.message}`);
    return;
  }
  const absolutePath = getAbsolutePath({ category, storagePath });
  try {
    await fs.promises.unlink(absolutePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

module.exports = {
  saveBuffer,
  createDownloadUrl,
  getAbsolutePath,
  readStoredFile,
  deleteStoredFile,
  useSupabase,
};
