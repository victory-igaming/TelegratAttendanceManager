import "dotenv/config";
import { readFile } from "fs/promises";
import { resolve } from "path";
import pg from "pg";

const { Pool } = pg;

export async function runMigrations() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const sql = await readFile(resolve(process.cwd(), "drizzle/migrations/0001_attendance_v2.sql"), "utf8");
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  runMigrations()
    .then(() => console.log("Attendance v2 migration completed."))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
