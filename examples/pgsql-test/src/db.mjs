import "dotenv/config";
import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
  // connectionString: process.env.DATABASE_URL,
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

async function query(text, params) {
  return pool.query(text, params);
}

export { pool, query };
