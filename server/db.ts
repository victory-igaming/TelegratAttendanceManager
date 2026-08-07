import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Attendance actions should fail quickly instead of sitting in an unbounded
 * PostgreSQL wait. These values are configurable for larger deployments, but
 * the defaults keep an unhealthy database from turning a button click into a
 * one-minute-late attendance timestamp.
 */
export const databaseTimeouts = {
  connectionTimeoutMillis: positiveIntegerEnv("DB_CONNECTION_TIMEOUT_MS", 5_000),
  queryTimeoutMillis: positiveIntegerEnv("DB_QUERY_TIMEOUT_MS", 20_000),
};

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: databaseTimeouts.connectionTimeoutMillis,
  query_timeout: databaseTimeouts.queryTimeoutMillis,
  keepAlive: true,
});

export const db = drizzle(pool, { schema });
