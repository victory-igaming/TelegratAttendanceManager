import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("attendance v2 migration upgrades the legacy schema and preserves data", async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE users (
      id serial PRIMARY KEY,
      telegram_id text NOT NULL UNIQUE,
      username text,
      full_name text,
      email text,
      timezone text DEFAULT 'UTC',
      country text,
      is_admin boolean DEFAULT false,
      is_active boolean DEFAULT true,
      photo_file_id text,
      created_at timestamp DEFAULT now()
    );
    CREATE TABLE break_categories (
      id serial PRIMARY KEY,
      name text NOT NULL,
      start_command text NOT NULL UNIQUE,
      end_command text NOT NULL UNIQUE,
      duration integer NOT NULL,
      notification_time text,
      country text,
      is_active boolean DEFAULT true
    );
    CREATE TABLE bot_settings (
      id serial PRIMARY KEY,
      bot_token text,
      report_emails text[],
      report_telegram_ids text[],
      report_schedule text
    );
    CREATE TABLE telegram_groups (
      id serial PRIMARY KEY,
      chat_id text NOT NULL UNIQUE,
      title text,
      is_active boolean DEFAULT true
    );
    CREATE TABLE breaks (
      id serial PRIMARY KEY,
      user_id integer NOT NULL REFERENCES users(id),
      category_id integer REFERENCES break_categories(id),
      type text NOT NULL,
      start_time timestamp NOT NULL,
      end_time timestamp,
      duration integer,
      date text NOT NULL
    );
    INSERT INTO users (telegram_id, full_name) VALUES ('1001', 'Legacy Employee');
    INSERT INTO break_categories (name, start_command, end_command, duration) VALUES ('Tea', 'tea', 'endtea', 15);
    INSERT INTO breaks (user_id, category_id, type, start_time, date) VALUES
      (1, 1, 'Tea', now() - interval '20 minutes', '2026-07-04'),
      (1, 1, 'Tea', now() - interval '10 minutes', '2026-07-04');
  `);

  const migration = await readFile("drizzle/migrations/0001_attendance_v2.sql", "utf8");
  await db.exec(migration);

  const employee = await db.query<{ employee_code: string; telegram_id: string }>(
    "SELECT employee_code, telegram_id FROM users WHERE id = 1",
  );
  assert.equal(employee.rows[0].employee_code, "TG-1");
  assert.equal(employee.rows[0].telegram_id, "1001");

  const duplicateCheck = await db.query<{ active_count: number }>(
    "SELECT count(*)::int AS active_count FROM breaks WHERE user_id = 1 AND end_time IS NULL",
  );
  assert.equal(duplicateCheck.rows[0].active_count, 1);

  const smokeBreak = await db.query<{ max_occurrences: number; duration: number }>(
    "SELECT max_occurrences, duration FROM break_categories WHERE start_command = 'smoke'",
  );
  assert.equal(smokeBreak.rows[0].max_occurrences, 3);
  assert.equal(smokeBreak.rows[0].duration, 10);

  const tables = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('shifts','workstations','office_networks','audit_logs','telegram_updates')",
  );
  assert.equal(tables.rows.length, 5);
  await db.close();
});

test("attendance v2 migration installs cleanly on an empty database", async () => {
  const db = new PGlite();
  const migration = await readFile("drizzle/migrations/0001_attendance_v2.sql", "utf8");
  await db.exec(migration);

  const tables = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','breaks','break_categories','bot_settings','telegram_groups','shifts','workstations','office_networks','audit_logs','telegram_updates')",
  );
  assert.equal(tables.rows.length, 10);

  const defaults = await db.query<{ smoke_count: number; settings_count: number }>(`
    SELECT
      (SELECT count(*)::int FROM break_categories WHERE start_command = 'smoke') AS smoke_count,
      (SELECT count(*)::int FROM bot_settings) AS settings_count
  `);
  assert.equal(defaults.rows[0].smoke_count, 1);
  assert.equal(defaults.rows[0].settings_count, 1);

  await db.close();
});
