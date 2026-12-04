const app = require("./app");
const env = require("./config/env");
const { ping, closePool } = require("./config/database");

const server = app.listen(env.port, () => {
  console.log(`Digital Heroes API listening on ${env.appUrl}${env.apiPrefix}`);
  console.log(`Environment: ${env.nodeEnv}`);

  if (env.databaseUrl) {
    ping()
      .then(() => console.log("Database connection verified"))
      .catch((error) => console.warn(`Database not reachable yet: ${error.message}`));
  } else {
    console.warn("DATABASE_URL is not set. Database-backed endpoints will return 503.");
  }
});

function shutdown(signal) {
  console.log(`\n${signal} received. Shutting down gracefully...`);
  server.close(async () => {
    try {
      await closePool();
    } catch (error) {
      console.error("Error closing database pool", error.message);
    } finally {
      process.exit(0);
    }
  });

  setTimeout(() => {
    console.error("Forcing shutdown after timeout");
    process.exit(1);
  }, 10000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception", error);
  shutdown("uncaughtException");
});

module.exports = server;
