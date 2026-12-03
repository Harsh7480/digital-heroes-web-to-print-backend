const Stripe = require("stripe");
const env = require("./env");

let stripe = null;

function isConfigured() {
  return Boolean(env.stripeSecretKey);
}

function getStripe() {
  if (!isConfigured()) return null;
  if (!stripe) {
    stripe = new Stripe(env.stripeSecretKey, {
      apiVersion: "2024-06-20",
      appInfo: { name: "digital-heroes-web-to-print", version: "1.0.0" },
    });
  }
  return stripe;
}

module.exports = {
  isConfigured,
  getStripe,
};
