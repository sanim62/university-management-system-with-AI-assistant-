const { Pool } = require("pg");
require("dotenv").config();

// Supabase's pooled connection needs SSL; disable strict cert checking
// for local/dev use. In production, use Supabase's provided CA bundle instead.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

pool.on("error", (err) => {
  console.error("Unexpected error on idle Postgres client", err);
});

module.exports = pool;
