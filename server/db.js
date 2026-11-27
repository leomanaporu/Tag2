import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const root = path.dirname(fileURLToPath(import.meta.url))
export const projectRoot = path.resolve(root, '..')
export const databasePath = path.resolve(projectRoot, process.env.TASKIT_DATABASE_PATH || 'data/taskit.sqlite')

fs.mkdirSync(path.dirname(databasePath), { recursive: true })

export const db = new Database(databasePath)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')

const addColumnIfMissing = (table, column, definition) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

export const initDb = () => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('superuser', 'admin', 'worker')),
      active INTEGER NOT NULL DEFAULT 1,
      skills TEXT NOT NULL DEFAULT '[]',
      hourly_rate REAL NOT NULL DEFAULT 0,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      can_view_billing INTEGER NOT NULL DEFAULT 1,
      can_delete_records INTEGER NOT NULL DEFAULT 1,
      reset_token_hash TEXT,
      reset_token_expires INTEGER,
      approval_status TEXT NOT NULL DEFAULT 'approved',
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_info TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at INTEGER NOT NULL,
      superuser_verified_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_registration (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      serial_hash TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT NOT NULL DEFAULT ''
    );

    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_password_reset_per_user
      ON password_reset_requests(user_id) WHERE status = 'pending';

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      billing_address TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_sites (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      site_name TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL,
      lng REAL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      site_id INTEGER REFERENCES customer_sites(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      serial_number TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      warranty_expires TEXT NOT NULL DEFAULT '',
      maintenance_log TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS task_templates (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'Normal',
      estimated_minutes INTEGER NOT NULL DEFAULT 60,
      checklist TEXT NOT NULL DEFAULT '[]',
      required_parts TEXT NOT NULL DEFAULT '[]',
      default_fee REAL NOT NULL DEFAULT 0,
      required_skills TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      scheduled_start TEXT NOT NULL DEFAULT '',
      scheduled_end TEXT NOT NULL DEFAULT '',
      sla_due_at TEXT NOT NULL DEFAULT '',
      customer TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      site_id INTEGER REFERENCES customer_sites(id) ON DELETE SET NULL,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      location TEXT NOT NULL,
      lat REAL,
      lng REAL,
      fee REAL NOT NULL DEFAULT 0 CHECK (fee >= 0),
      status TEXT NOT NULL DEFAULT 'Scheduled',
      priority TEXT NOT NULL DEFAULT 'Normal',
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      prerequisite_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      recurrence_rule TEXT NOT NULL DEFAULT 'none',
      recurrence_parent_id INTEGER,
      estimated_minutes INTEGER NOT NULL DEFAULT 60,
      required_skills TEXT NOT NULL DEFAULT '[]',
      internal_notes TEXT NOT NULL DEFAULT '',
      customer_notes TEXT NOT NULL DEFAULT '',
      signature_data TEXT NOT NULL DEFAULT '',
      signed_by TEXT NOT NULL DEFAULT '',
      signed_at TEXT NOT NULL DEFAULT '',
      gps_checkin_lat REAL,
      gps_checkin_lng REAL,
      gps_checkin_at TEXT NOT NULL DEFAULT '',
      feedback_token TEXT NOT NULL DEFAULT '',
      feedback_rating INTEGER,
      feedback_comment TEXT NOT NULL DEFAULT '',
      portal_token TEXT NOT NULL DEFAULT '',
      payment_state TEXT NOT NULL DEFAULT 'Unpaid',
      paid_amount REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      pending_delete INTEGER NOT NULL DEFAULT 0,
      delete_reason TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS task_checklists (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_by INTEGER REFERENCES users(id),
      completed_at TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS task_time_logs (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL DEFAULT '',
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS task_photos (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('before', 'after', 'receipt')),
      data_url TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id INTEGER PRIMARY KEY,
      sku TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      quantity INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 5,
      unit_cost REAL NOT NULL DEFAULT 0,
      location TEXT NOT NULL DEFAULT 'Warehouse',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS task_parts (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      added_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY,
      task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      items TEXT NOT NULL DEFAULT '[]',
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS worker_availability (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day_of_week INTEGER,
      start_time TEXT NOT NULL DEFAULT '08:00',
      end_time TEXT NOT NULL DEFAULT '17:00',
      is_off INTEGER NOT NULL DEFAULT 0,
      pto_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      actor_user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT 'task',
      target_id INTEGER,
      task_id INTEGER,
      details TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  // Safe migrations for existing databases
  addColumnIfMissing('users', 'active', 'INTEGER NOT NULL DEFAULT 1')
  addColumnIfMissing('users', 'skills', "TEXT NOT NULL DEFAULT '[]'")
  addColumnIfMissing('users', 'hourly_rate', 'REAL NOT NULL DEFAULT 0')
  addColumnIfMissing('users', 'totp_secret', 'TEXT')
  addColumnIfMissing('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('users', 'can_view_billing', 'INTEGER NOT NULL DEFAULT 1')
  addColumnIfMissing('users', 'can_delete_records', 'INTEGER NOT NULL DEFAULT 1')
  addColumnIfMissing('users', 'reset_token_hash', 'TEXT')
  addColumnIfMissing('users', 'reset_token_expires', 'INTEGER')
  addColumnIfMissing('users', 'approval_status', "TEXT NOT NULL DEFAULT 'approved'")
  addColumnIfMissing('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0')

  addColumnIfMissing('inventory_items', 'purchased_by', "TEXT NOT NULL DEFAULT ''")

  addColumnIfMissing('sessions', 'device_info', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'ip_address', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'created_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'superuser_verified_at', 'INTEGER NOT NULL DEFAULT 0')
  db.exec("UPDATE sessions SET created_at = datetime('now') WHERE created_at = ''")

  addColumnIfMissing('audit_log', 'target_type', "TEXT NOT NULL DEFAULT 'task'")
  addColumnIfMissing('audit_log', 'target_id', 'INTEGER')
  addColumnIfMissing('audit_log', 'ip_address', "TEXT NOT NULL DEFAULT ''")

  // Migrate databases created by older TaskIT versions.
  addColumnIfMissing('tasks', 'scheduled_start', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'scheduled_end', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'sla_due_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'customer_id', 'INTEGER')
  addColumnIfMissing('tasks', 'site_id', 'INTEGER')
  addColumnIfMissing('tasks', 'asset_id', 'INTEGER')
  addColumnIfMissing('tasks', 'lat', 'REAL')
  addColumnIfMissing('tasks', 'lng', 'REAL')
  addColumnIfMissing('tasks', 'priority', "TEXT NOT NULL DEFAULT 'Normal'")
  addColumnIfMissing('tasks', 'assigned_to', 'INTEGER')
  addColumnIfMissing('tasks', 'prerequisite_task_id', 'INTEGER')
  addColumnIfMissing('tasks', 'recurrence_rule', "TEXT NOT NULL DEFAULT 'none'")
  addColumnIfMissing('tasks', 'recurrence_parent_id', 'INTEGER')
  addColumnIfMissing('tasks', 'estimated_minutes', 'INTEGER NOT NULL DEFAULT 60')
  addColumnIfMissing('tasks', 'required_skills', "TEXT NOT NULL DEFAULT '[]'")
  addColumnIfMissing('tasks', 'internal_notes', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'customer_notes', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'signature_data', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'signed_by', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'signed_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'gps_checkin_lat', 'REAL')
  addColumnIfMissing('tasks', 'gps_checkin_lng', 'REAL')
  addColumnIfMissing('tasks', 'gps_checkin_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'feedback_token', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'feedback_rating', 'INTEGER')
  addColumnIfMissing('tasks', 'feedback_comment', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'portal_token', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'payment_state', "TEXT NOT NULL DEFAULT 'Unpaid'")
  addColumnIfMissing('tasks', 'paid_amount', 'REAL NOT NULL DEFAULT 0')
  addColumnIfMissing('tasks', 'tax_rate', 'REAL NOT NULL DEFAULT 0')
  addColumnIfMissing('tasks', 'pending_delete', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('tasks', 'delete_reason', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('tasks', 'completed_at', "TEXT NOT NULL DEFAULT ''")

  const taskSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get()?.sql || ''
  if (/CHECK\s*\(\s*status\s+IN\s*\(\s*'live'\s*,\s*'done'\s*\)/i.test(taskSchema)) {
    db.pragma('foreign_keys = OFF')
    db.exec(`
      ALTER TABLE tasks RENAME TO tasks_legacy;
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        scheduled_start TEXT NOT NULL DEFAULT '',
        scheduled_end TEXT NOT NULL DEFAULT '',
        sla_due_at TEXT NOT NULL DEFAULT '',
        customer TEXT NOT NULL,
        customer_id INTEGER,
        site_id INTEGER,
        asset_id INTEGER,
        location TEXT NOT NULL,
        lat REAL,
        lng REAL,
        fee REAL NOT NULL DEFAULT 0 CHECK (fee >= 0),
        status TEXT NOT NULL DEFAULT 'Scheduled',
        priority TEXT NOT NULL DEFAULT 'Normal',
        assigned_to INTEGER,
        prerequisite_task_id INTEGER,
        recurrence_rule TEXT NOT NULL DEFAULT 'none',
        recurrence_parent_id INTEGER,
        estimated_minutes INTEGER NOT NULL DEFAULT 60,
        required_skills TEXT NOT NULL DEFAULT '[]',
        internal_notes TEXT NOT NULL DEFAULT '',
        customer_notes TEXT NOT NULL DEFAULT '',
        signature_data TEXT NOT NULL DEFAULT '',
        signed_by TEXT NOT NULL DEFAULT '',
        signed_at TEXT NOT NULL DEFAULT '',
        gps_checkin_lat REAL,
        gps_checkin_lng REAL,
        gps_checkin_at TEXT NOT NULL DEFAULT '',
        feedback_token TEXT NOT NULL DEFAULT '',
        feedback_rating INTEGER,
        feedback_comment TEXT NOT NULL DEFAULT '',
        portal_token TEXT NOT NULL DEFAULT '',
        payment_state TEXT NOT NULL DEFAULT 'Unpaid',
        paid_amount REAL NOT NULL DEFAULT 0,
        tax_rate REAL NOT NULL DEFAULT 0,
        pending_delete INTEGER NOT NULL DEFAULT 0,
        delete_reason TEXT NOT NULL DEFAULT '',
        created_by INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        completed_at TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO tasks (
        id, date, customer, location, fee, status, payment_state,
        pending_delete, delete_reason, created_by, created_at,
        scheduled_start, scheduled_end, sla_due_at, customer_id, site_id,
        asset_id, lat, lng, priority, assigned_to, prerequisite_task_id,
        recurrence_rule, recurrence_parent_id, estimated_minutes,
        required_skills, internal_notes, customer_notes, signature_data,
        signed_by, signed_at, gps_checkin_lat, gps_checkin_lng, gps_checkin_at,
        feedback_token, feedback_rating, feedback_comment, portal_token,
        paid_amount, tax_rate, completed_at
      )
      SELECT
        id, date, customer, location, fee,
        CASE WHEN lower(status) = 'done' THEN 'Completed' ELSE 'Scheduled' END,
        CASE
          WHEN lower(payment_state) = 'paid' THEN 'Paid'
          WHEN lower(payment_state) = 'pending_admin' THEN 'Pending Admin'
          ELSE 'Unpaid'
        END,
        pending_delete, delete_reason,
        COALESCE(created_by, (SELECT id FROM users LIMIT 1), 1),
        created_at,
        scheduled_start, scheduled_end, sla_due_at, customer_id, site_id,
        asset_id, lat, lng, priority, assigned_to, prerequisite_task_id,
        recurrence_rule, recurrence_parent_id, estimated_minutes,
        required_skills, internal_notes, customer_notes, signature_data,
        signed_by, signed_at, gps_checkin_lat, gps_checkin_lng, gps_checkin_at,
        feedback_token, feedback_rating, feedback_comment, portal_token,
        paid_amount, tax_rate, completed_at
      FROM tasks_legacy;
      DROP TABLE tasks_legacy;
    `)

    for (const [table, createSql, columns] of [
      ['task_checklists', `CREATE TABLE task_checklists (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, completed_by INTEGER REFERENCES users(id), completed_at TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0)`, 'id, task_id, title, completed, completed_by, completed_at, sort_order'],
      ['task_time_logs', `CREATE TABLE task_time_logs (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, started_at TEXT NOT NULL, ended_at TEXT NOT NULL DEFAULT '', duration_seconds INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '')`, 'id, task_id, user_id, started_at, ended_at, duration_seconds, notes'],
      ['task_photos', `CREATE TABLE task_photos (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK (kind IN ('before', 'after', 'receipt')), data_url TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', amount REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))`, 'id, task_id, user_id, kind, data_url, caption, amount, created_at'],
      ['task_parts', `CREATE TABLE task_parts (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL, item_name TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, added_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')))`, 'id, task_id, inventory_item_id, item_name, quantity, unit_price, added_by, created_at'],
      ['quotes', `CREATE TABLE quotes (id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL, customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL, title TEXT NOT NULL, items TEXT NOT NULL DEFAULT '[]', subtotal REAL NOT NULL DEFAULT 0, tax_rate REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Draft', created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')))`, 'id, task_id, customer_id, title, items, subtotal, tax_rate, total, status, created_by, created_at'],
    ]) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
      if (exists) {
        db.exec(`ALTER TABLE ${table} RENAME TO ${table}_legacy`)
        db.exec(createSql)
        db.exec(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_legacy`)
        db.exec(`DROP TABLE ${table}_legacy`)
      }
    }
    db.pragma('foreign_keys = ON')
  }

  const defaultSettings = {
    company_name: process.env.TASKIT_COMPANY_NAME?.trim() || 'TaskIT Field Services',
    company_address: '',
    company_tax_id: '',
    company_logo: '',
    brand_color: '#dc2626',
    smtp_host: '',
    smtp_port: '587',
    smtp_user: '',
    smtp_pass: '',
    smtp_from: '',
    webhook_url: '',
    webhook_events: '["task.assigned","task.en_route","task.completed"]',
  }
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v)
  }
}

export const getSettingsMap = () => {
  const rows = db.prepare('SELECT key, value FROM settings').all()
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}
