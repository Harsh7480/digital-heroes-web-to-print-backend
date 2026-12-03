const { ZodError } = require("zod");
const multer = require("multer");
const ApiError = require("../utils/ApiError");
const env = require("../config/env");

function notFound(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

function normalizeZodError(error) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
    code: issue.code,
  }));
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  let statusCode = error.statusCode || 500;
  let message = error.message || "Internal server error";
  let details = error.details || null;

  if (error instanceof ZodError) {
    statusCode = 422;
    message = "Validation failed";
    details = normalizeZodError(error);
  }

  if (error instanceof multer.MulterError) {
    statusCode = 400;
    message = error.code === "LIMIT_FILE_SIZE" ? "Uploaded file is too large" : error.message;
  }

  if (error.code === "23505") {
    statusCode = 409;
    message = "A record with these details already exists";
    details = error.detail;
  }

  if (error.code === "23503") {
    statusCode = 409;
    message = "This action references a record that does not exist";
    details = error.detail;
  }

  if (error.code === "23514") {
    statusCode = 400;
    message = "A database constraint rejected this value";
    details = error.detail;
  }

  if (error.type === "StripeSignatureVerificationError") {
    statusCode = 400;
    message = "Invalid Stripe webhook signature";
  }

  if (statusCode >= 500) {
    console.error(error);
  }

  const body = {
    success: false,
    message: env.isProduction && statusCode >= 500 ? "Internal server error" : message,
  };

  if (details) body.errors = details;
  if (!env.isProduction && statusCode >= 500) body.stack = error.stack;

  return res.status(statusCode).json(body);
}

module.exports = {
  notFound,
  errorHandler,
};
