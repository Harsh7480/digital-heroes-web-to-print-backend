const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./proofs.service");

const listAdmin = asyncHandler(async (req, res) => {
  const result = await service.listAdminProofs(req.validatedQuery);
  return sendSuccess(res, result.proofs, 200, result.meta);
});

const submit = asyncHandler(async (req, res) => {
  const proof = await service.submitProof(req.user.id, req.user.role, req.body, req);
  await logAudit({
    actorId: req.user.id,
    action: "proof.submitted",
    entityType: "proof",
    entityId: proof.id,
    metadata: { orderId: proof.orderId, version: proof.version },
    req,
  });
  return sendCreated(res, proof, { message: "Proof submitted" });
});

const listByOrder = asyncHandler(async (req, res) => {
  const proofs = await service.listByOrder(req.validatedParams.orderId, req.user.id, req.user.role);
  return sendSuccess(res, proofs);
});

const getById = asyncHandler(async (req, res) => {
  const proof = await service.getProof(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, proof);
});

const approve = asyncHandler(async (req, res) => {
  const proof = await service.approveProof(req.validatedParams.id, req.user.id, req.user.role, req.body, req);
  await logAudit({
    actorId: req.user.id,
    action: "proof.approved",
    entityType: "proof",
    entityId: proof.id,
    metadata: { orderId: proof.orderId, version: proof.version, approvedBy: proof.approvedBy },
    req,
  });
  return sendSuccess(res, proof, 200, { message: "Proof approved and production unlocked" });
});

const requestChanges = asyncHandler(async (req, res) => {
  const proof = await service.requestChanges(req.validatedParams.id, req.user.id, req.user.role, req.body, req);
  await logAudit({
    actorId: req.user.id,
    action: "proof.changes_requested",
    entityType: "proof",
    entityId: proof.id,
    metadata: { orderId: proof.orderId, version: proof.version },
    req,
  });
  return sendSuccess(res, proof, 200, { message: "Changes requested" });
});

const versions = asyncHandler(async (req, res) => {
  const proofs = await service.getVersions(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, proofs);
});

module.exports = {
  listAdmin,
  submit,
  listByOrder,
  getById,
  approve,
  requestChanges,
  versions,
};
