const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function optionalBool(value) {
  if (value === undefined || value === null || value === "") return undefined;
  return String(value).toLowerCase() === "true";
}

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function float(value, fallback) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  isProduction: process.env.NODE_ENV === "production",
  port: int(process.env.PORT, 5000),
  apiPrefix: process.env.API_PREFIX || "/api/v1",
  appUrl: process.env.APP_URL || "http://localhost:5000",
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:3000",
  corsOrigins: (process.env.CORS_ORIGINS || process.env.FRONTEND_URL || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  databaseUrl: process.env.DATABASE_URL || "",
  databaseSsl: bool(process.env.DATABASE_SSL, true),
  databasePoolMax: int(process.env.DATABASE_POOL_MAX, 10),
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || "development-only-access-secret",
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
  refreshTokenDays: int(process.env.REFRESH_TOKEN_DAYS, 7),
  cookieSecure: optionalBool(process.env.COOKIE_SECURE),
  cookieSameSite: process.env.COOKIE_SAME_SITE || undefined,
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  passwordResetMinutes: int(process.env.PASSWORD_RESET_MINUTES, 60),
  taxType: process.env.TAX_TYPE || "GST",
  gstRate: float(process.env.GST_RATE, 0.18),
  currency: process.env.CURRENCY || "INR",
  currencySymbol: process.env.CURRENCY_SYMBOL || "₹",
  defaultBleedMm: float(process.env.DEFAULT_BLEED_MM, 3),
  printDpi: int(process.env.PRINT_DPI, 300),
  fileStorageDriver: process.env.FILE_STORAGE_DRIVER || "local",
  uploadDir: process.env.UPLOAD_DIR || "uploads",
  productionFileDir: process.env.PRODUCTION_FILE_DIR || "production-files",
  variableDataDir: process.env.VARIABLE_DATA_DIR || "variable-data-output",
  maxUploadMb: int(process.env.MAX_UPLOAD_MB, 50),
  maxCsvRows: int(process.env.MAX_CSV_ROWS, 5000),
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  supabaseStorageBucket: process.env.SUPABASE_STORAGE_BUCKET || "artwork",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  onlinePaymentsEnabled: bool(process.env.ONLINE_PAYMENTS_ENABLED, false),
  stripeSuccessUrl: process.env.STRIPE_SUCCESS_URL || "http://localhost:3000/dashboard/orders?payment=success",
  stripeCancelUrl: process.env.STRIPE_CANCEL_URL || "http://localhost:3000/checkout?payment=cancelled",
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: int(process.env.SMTP_PORT, 587),
  smtpSecure: bool(process.env.SMTP_SECURE, false),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  smtpFrom: process.env.SMTP_FROM || "Digital Heroes <no-reply@digitalheroes.test>",
  rateLimitWindowMs: int(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
  rateLimitMax: int(process.env.RATE_LIMIT_MAX, 300),
  authRateLimitMax: int(process.env.AUTH_RATE_LIMIT_MAX, 20),
  adminName: process.env.ADMIN_NAME || "Platform Admin",
  adminEmail: process.env.ADMIN_EMAIL || "admin@digitalheroes.test",
  adminPassword: process.env.ADMIN_PASSWORD || "ChangeMe123!",
};

module.exports = env;
