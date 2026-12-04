const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const compression = require("compression");
const morgan = require("morgan");

const env = require("./config/env");
const ApiError = require("./utils/ApiError");
const asyncHandler = require("./utils/asyncHandler");
const routes = require("./routes");
const paymentsController = require("./modules/payments/payments.controller");
const { generalLimiter } = require("./middlewares/rate-limit.middleware");
const { notFound, errorHandler } = require("./middlewares/error.middleware");

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (env.corsOrigins.includes("*") || env.corsOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new ApiError(403, `Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
  })
);

app.use(compression());

if (!env.isProduction) {
  app.use(morgan("dev"));
}

app.get("/health", (req, res) => {
  res.json({
    success: true,
    data: {
      status: "ok",
      service: "digital-heroes-web-to-print-backend",
      environment: env.nodeEnv,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    },
  });
});

app.post(
  `${env.apiPrefix}/payments/webhook`,
  express.raw({ type: "application/json" }),
  asyncHandler(paymentsController.webhook)
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use(env.apiPrefix, generalLimiter, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
