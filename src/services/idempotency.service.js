const ApiError = require("../utils/ApiError");

const entries = new Map();
const TTL_MS = 10 * 60 * 1000;

function pruneExpired(now = Date.now()) {
  for (const [key, entry] of entries) {
    if (now - entry.createdAt > TTL_MS) entries.delete(key);
  }
}

function validateKey(key) {
  if (!key) return null;
  const normalized = String(key).trim();
  if (normalized.length < 8 || normalized.length > 200) {
    throw ApiError.badRequest("Idempotency-Key must be between 8 and 200 characters");
  }
  return normalized;
}

async function run(key, task) {
  const normalized = validateKey(key);
  if (!normalized) {
    return { value: await task(), replayed: false };
  }

  pruneExpired();
  const existing = entries.get(normalized);
  if (existing) {
    return { value: await existing.promise, replayed: true };
  }

  const entry = {
    createdAt: Date.now(),
    promise: Promise.resolve().then(task),
  };
  entries.set(normalized, entry);

  try {
    return { value: await entry.promise, replayed: false };
  } catch (error) {
    entries.delete(normalized);
    throw error;
  }
}

module.exports = {
  run,
  validateKey,
};
