BEGIN;

-- Bootstrap the legacy core tables when installing on a completely fresh database.
-- Existing installations are left untouched and then upgraded below.
CREATE TABLE IF NOT EXISTS departments (
  id serial PRIMARY KEY,
  name text NOT NULL,
  description text,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS departments_name_idx ON departments(name);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  telegram_id text UNIQUE,
  username text,
  full_name text,
  email text,
  timezone text DEFAULT 'UTC',
  country text,
  is_admin boolean DEFAULT false,
  is_active boolean DEFAULT true,
  photo_file_id text,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS break_categories (
  id serial PRIMARY KEY,
  name text NOT NULL,
  start_command text NOT NULL UNIQUE,
  end_command text NOT NULL UNIQUE,
  duration integer NOT NULL,
  notification_time text,
  country text,
  is_active boolean DEFAULT true
);

CREATE TABLE IF NOT EXISTS bot_settings (
  id serial PRIMARY KEY,
  bot_token text,
  report_emails text[],
  report_telegram_ids text[],
  report_schedule text
);

CREATE TABLE IF NOT EXISTS telegram_groups (
  id serial PRIMARY KEY,
  chat_id text NOT NULL UNIQUE,
  title text,
  is_active boolean DEFAULT true
);

CREATE TABLE IF NOT EXISTS breaks (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  category_id integer REFERENCES break_categories(id),
  type text NOT NULL,
  start_time timestamp with time zone NOT NULL,
  end_time timestamp with time zone,
  duration integer,
  date text NOT NULL
);

ALTER TABLE users ALTER COLUMN telegram_id DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_code text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS department text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS department_id integer;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now();
UPDATE users SET employee_code = 'TG-' || id::text WHERE employee_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_employee_code_idx ON users(employee_code) WHERE employee_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id_idx ON users(telegram_id) WHERE telegram_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_department_id_idx ON users(department_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_department_id_departments_id_fk') THEN
    ALTER TABLE users ADD CONSTRAINT users_department_id_departments_id_fk
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL;
  END IF;
END $$;

INSERT INTO departments (name, is_active)
SELECT DISTINCT trim(department), true
FROM users
WHERE department IS NOT NULL AND trim(department) <> ''
ON CONFLICT (name) DO NOTHING;

UPDATE users AS employee
SET department_id = department_record.id,
    department = department_record.name
FROM departments AS department_record
WHERE employee.department_id IS NULL
  AND employee.department IS NOT NULL
  AND lower(trim(employee.department)) = lower(department_record.name);

ALTER TABLE break_categories ADD COLUMN IF NOT EXISTS max_occurrences integer;
ALTER TABLE break_categories ADD COLUMN IF NOT EXISTS counts_toward_allowance boolean DEFAULT true;
ALTER TABLE break_categories ADD COLUMN IF NOT EXISTS icon text DEFAULT '☕';

CREATE TABLE IF NOT EXISTS department_break_policies (
  id serial PRIMARY KEY,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  category_id integer NOT NULL REFERENCES break_categories(id) ON DELETE CASCADE,
  duration integer NOT NULL,
  max_occurrences integer,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS department_break_policies_department_category_idx
  ON department_break_policies(department_id, category_id);
CREATE INDEX IF NOT EXISTS department_break_policies_department_idx
  ON department_break_policies(department_id);

ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS office_timezone text DEFAULT 'Asia/Colombo';
ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS default_break_allowance_minutes integer DEFAULT 60;
ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS require_network_verification boolean DEFAULT false;
ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS allow_break_overage boolean DEFAULT true;
ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS mini_app_url text;
ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS webhook_secret text;

CREATE TABLE IF NOT EXISTS workstations (
  id serial PRIMARY KEY,
  name text NOT NULL,
  telegram_id text NOT NULL UNIQUE,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workstation_bindings (
  id serial PRIMARY KEY,
  workstation_id integer NOT NULL REFERENCES workstations(id),
  user_id integer NOT NULL REFERENCES users(id),
  bound_at timestamp with time zone NOT NULL DEFAULT now(),
  unbound_at timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS workstation_bindings_active_workstation_idx ON workstation_bindings(workstation_id) WHERE unbound_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS workstation_bindings_active_employee_idx ON workstation_bindings(user_id) WHERE unbound_at IS NULL;

CREATE TABLE IF NOT EXISTS office_networks (
  id serial PRIMARY KEY,
  name text NOT NULL,
  cidr text NOT NULL UNIQUE,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shifts (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  workstation_id integer REFERENCES workstations(id),
  start_time timestamp with time zone NOT NULL,
  end_time timestamp with time zone,
  date text NOT NULL,
  break_allowance_minutes integer NOT NULL DEFAULT 60,
  total_break_minutes integer NOT NULL DEFAULT 0,
  start_ip text,
  end_ip text,
  start_network_verified boolean DEFAULT false,
  end_network_verified boolean DEFAULT false,
  status text NOT NULL DEFAULT 'active',
  created_at timestamp with time zone DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS shifts_active_employee_idx ON shifts(user_id) WHERE end_time IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shifts_active_workstation_idx ON shifts(workstation_id) WHERE end_time IS NULL AND workstation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shifts_date_idx ON shifts(date);

ALTER TABLE breaks ADD COLUMN IF NOT EXISTS shift_id integer;
ALTER TABLE breaks ADD COLUMN IF NOT EXISTS counts_toward_allowance boolean DEFAULT true;
ALTER TABLE breaks ADD COLUMN IF NOT EXISTS exceeded_allowance boolean DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'breaks_shift_id_shifts_id_fk') THEN
    ALTER TABLE breaks ADD CONSTRAINT breaks_shift_id_shifts_id_fk FOREIGN KEY (shift_id) REFERENCES shifts(id);
  END IF;
END $$;

-- Older versions could create duplicate active breaks during concurrent Telegram updates.
-- Preserve the newest active break and safely close older duplicates before adding the constraint.
WITH ranked AS (
  SELECT id, start_time,
         row_number() OVER (PARTITION BY user_id ORDER BY start_time DESC, id DESC) AS row_number
  FROM breaks
  WHERE end_time IS NULL
)
UPDATE breaks AS record
SET end_time = record.start_time,
    duration = 0
FROM ranked
WHERE record.id = ranked.id AND ranked.row_number > 1;

CREATE UNIQUE INDEX IF NOT EXISTS breaks_active_employee_idx ON breaks(user_id) WHERE end_time IS NULL;
CREATE INDEX IF NOT EXISTS breaks_shift_idx ON breaks(shift_id);

CREATE TABLE IF NOT EXISTS telegram_updates (
  id serial PRIMARY KEY,
  update_id text NOT NULL UNIQUE,
  processed_at timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id serial PRIMARY KEY,
  user_id integer REFERENCES users(id),
  action text NOT NULL,
  details text,
  ip_address text,
  created_at timestamp with time zone DEFAULT now()
);

INSERT INTO bot_settings (office_timezone, default_break_allowance_minutes, require_network_verification, allow_break_overage)
SELECT 'Asia/Colombo', 60, false, true
WHERE NOT EXISTS (SELECT 1 FROM bot_settings);

INSERT INTO break_categories (name, start_command, end_command, duration, max_occurrences, counts_toward_allowance, icon, is_active)
VALUES
  ('Meal Break', 'meal', 'endmeal', 30, 1, true, '🍽️', true),
  ('Smoke Break', 'smoke', 'endsmoke', 10, 3, true, '🚬', true),
  ('Tea Break', 'tea', 'endtea', 10, NULL, true, '🫖', true)
ON CONFLICT (start_command) DO NOTHING;

INSERT INTO department_break_policies (
  department_id,
  category_id,
  duration,
  max_occurrences,
  is_active
)
SELECT
  department_record.id,
  category.id,
  category.duration,
  category.max_occurrences,
  true
FROM departments AS department_record
CROSS JOIN break_categories AS category
ON CONFLICT (department_id, category_id) DO NOTHING;


ALTER TABLE break_categories
  ADD COLUMN IF NOT EXISTS include_in_total_allowance boolean;

-- Preserve the previous behavior for existing rows on the first migration.
UPDATE break_categories
SET include_in_total_allowance = COALESCE(counts_toward_allowance, true)
WHERE include_in_total_allowance IS NULL;

ALTER TABLE break_categories
  ALTER COLUMN include_in_total_allowance SET DEFAULT true;

ALTER TABLE break_categories
  ALTER COLUMN include_in_total_allowance SET NOT NULL;

COMMIT;
