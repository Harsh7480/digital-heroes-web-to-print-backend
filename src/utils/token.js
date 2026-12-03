const crypto = require("crypto");

function createOpaqueToken(bytes = 48) {
  const token = crypto.randomBytes(bytes).toString("hex");
  return {
    token,
    hash: hashToken(token),
  };
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function createChecksum(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function randomFileId() {
  return crypto.randomUUID();
}

module.exports = {
  createOpaqueToken,
  hashToken,
  createChecksum,
  randomFileId,
};
