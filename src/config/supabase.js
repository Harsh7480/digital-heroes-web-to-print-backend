const { createClient } = require("@supabase/supabase-js");
const env = require("./env");

let client = null;

function isConfigured() {
  return Boolean(env.supabaseUrl && env.supabaseServiceRoleKey);
}

function getSupabase() {
  if (!isConfigured()) return null;
  if (!client) {
    client = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

module.exports = {
  isConfigured,
  getSupabase,
};
