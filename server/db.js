import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = path.dirname(fileURLToPath(import.meta.url))
export const projectRoot = path.resolve(root, '..')
export const databasePath = path.resolve(projectRoot, process.env.TASKIT_DATABASE_PATH || 'data/taskit.sqlite')

fs.mkdirSync(path.dirname(databasePath), { recursive: true })

export const openDatabase = (dbPath, options = {}) => {
  const database = new DatabaseSync(dbPath, options)
  const originalPrepare = database.prepare.bind(database)
  database.prepare = (sql) => {
    const stmt = originalPrepare(sql)
    Object.defineProperty(stmt, 'reader', {
      get() {
        return stmt.columns().length > 0
      },
      configurable: true,
    })
    return stmt
  }
  database.pragma = (statement) => database.prepare(`PRAGMA ${statement}`).all()
  database.backup = async (destinationPath) => {
    database.prepare('VACUUM INTO ?').run(destinationPath)
  }
  database.transaction = (fn) => (...args) => {
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = fn(...args)
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }
  return database
}

export const db = openDatabase(databasePath)
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')
db.exec('PRAGMA busy_timeout = 5000;')
db.exec('PRAGMA secure_delete = ON;')

const addColumnIfMissing = (table, column, definition) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    return true
  }
  return false
}

const migrateCompanyPlanModel = () => {
  const companyColumns = db.prepare('PRAGMA table_info(companies)').all().map((column) => column.name)
  const companySchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'companies'").get()?.sql || ''
  if (companyColumns.includes('source') && companySchema.includes("'managed'")) return

  db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      for (const table of tenantTables) {
        db.exec(`DROP TRIGGER IF EXISTS require_${table}_company_insert`)
        db.exec(`DROP TRIGGER IF EXISTS require_${table}_company_update`)
      }
      db.exec(`
        CREATE TABLE companies_plan_migration (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL COLLATE NOCASE UNIQUE,
          serial_hash TEXT UNIQUE,
          active INTEGER NOT NULL DEFAULT 1,
          slug TEXT,
          plan_source TEXT NOT NULL DEFAULT 'invited' CHECK (plan_source IN ('invited', 'self_serve')),
          plan TEXT NOT NULL DEFAULT 'managed' CHECK (plan IN ('managed', 'trial', 'active', 'expired')),
          source TEXT NOT NULL DEFAULT 'invited' CHECK (source IN ('invited', 'self_signup')),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'expired', 'suspended')),
          trial_ends_at TEXT,
          subscription_period TEXT CHECK (subscription_period IN ('1m', '3m', '6m', '12m') OR subscription_period IS NULL),
          current_period_ends_at TEXT,
          subscription_status TEXT,
          seat_limit INTEGER NOT NULL DEFAULT 0,
          brand_color TEXT NOT NULL DEFAULT '#14151A',
          logo_data_url TEXT NOT NULL DEFAULT '',
          support_contact_name TEXT NOT NULL DEFAULT '',
          support_contact_link TEXT NOT NULL DEFAULT '',
          status_changed_at TEXT NOT NULL DEFAULT '',
          created_by INTEGER REFERENCES users(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO companies_plan_migration (
          id, name, serial_hash, active, slug, plan_source, plan, source, status,
          trial_ends_at, subscription_period, current_period_ends_at, subscription_status,
          seat_limit, brand_color, logo_data_url, support_contact_name, support_contact_link,
          status_changed_at, created_by, created_at
        )
        SELECT
          id, name, serial_hash, active, slug, plan_source, 'managed', 'invited', status,
          trial_ends_at, subscription_period, current_period_ends_at, subscription_status,
          seat_limit, brand_color, logo_data_url, support_contact_name, support_contact_link,
          status_changed_at, created_by, created_at
        FROM companies;
        DROP TABLE companies;
        ALTER TABLE companies_plan_migration RENAME TO companies;
      `)
    })()
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

const tenantTables = [
  'users',
  'password_reset_requests',
  'customers',
  'customer_sites',
  'assets',
  'task_templates',
  'tasks',
  'task_checklists',
  'task_time_logs',
  'task_photos',
  'inventory_items',
  'task_parts',
  'quotes',
  'worker_availability',
  'notifications',
  'audit_log',
  'page_views',
  'user_reports',
]

export const initDb = () => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      username TEXT,
      company_serial_verified INTEGER NOT NULL DEFAULT 1,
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
      email_verified_at TEXT DEFAULT (datetime('now')),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      serial_hash TEXT UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      slug TEXT,
      plan_source TEXT NOT NULL DEFAULT 'invited' CHECK (plan_source IN ('invited', 'self_serve')),
      plan TEXT NOT NULL DEFAULT 'managed' CHECK (plan IN ('managed', 'trial', 'active', 'expired')),
      source TEXT NOT NULL DEFAULT 'invited' CHECK (source IN ('invited', 'self_signup')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'expired', 'suspended')),
      trial_ends_at TEXT,
      subscription_period TEXT CHECK (subscription_period IN ('1m', '3m', '6m', '12m') OR subscription_period IS NULL),
      current_period_ends_at TEXT,
      subscription_status TEXT,
      seat_limit INTEGER NOT NULL DEFAULT 0,
      brand_color TEXT NOT NULL DEFAULT '#14151A',
      logo_data_url TEXT NOT NULL DEFAULT '',
      support_contact_name TEXT NOT NULL DEFAULT '',
      support_contact_link TEXT NOT NULL DEFAULT '',
      status_changed_at TEXT NOT NULL DEFAULT '',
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
      superuser_verified_at INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_settings (
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (company_id, key)
    );

    CREATE TABLE IF NOT EXISTS page_views (
      id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_reports (
      id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      submitted_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('bug', 'suggestion')),
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'New',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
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

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      revoked_at INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user
      ON email_verification_tokens(user_id, expires_at);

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
      status TEXT NOT NULL DEFAULT 'In Action',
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
      completed_at TEXT NOT NULL DEFAULT '',
      portal_expires_at INTEGER NOT NULL DEFAULT 0,
      feedback_expires_at INTEGER NOT NULL DEFAULT 0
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

    CREATE TABLE IF NOT EXISTS totp_recovery_codes (
      id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS company_invites (
      id INTEGER PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      company_name TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      revoked_at INTEGER,
      reissued_from INTEGER,
      plan_source TEXT NOT NULL DEFAULT 'invited' CHECK (plan_source IN ('invited', 'self_serve')),
      plan TEXT NOT NULL DEFAULT 'partner' CHECK (plan IN ('partner', 'trial', 'starter', 'team', 'business')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'expired', 'suspended')),
      seat_limit INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_company_invites_expires ON company_invites(expires_at);
    CREATE INDEX IF NOT EXISTS idx_company_invites_created_by ON company_invites(created_by);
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
  addColumnIfMissing('users', 'email_verified_at', "TEXT DEFAULT '1970-01-01T00:00:00.000Z'")
  addColumnIfMissing('users', 'username', 'TEXT')
  addColumnIfMissing('users', 'company_serial_verified', 'INTEGER NOT NULL DEFAULT 1')
  addColumnIfMissing('users', 'google_subject', 'TEXT')
  addColumnIfMissing('users', 'google_email_verified', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('users', 'totp_pending_secret', 'TEXT')
  addColumnIfMissing('users', 'totp_last_step', 'INTEGER NOT NULL DEFAULT 0')

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject_unique ON users(google_subject) WHERE google_subject IS NOT NULL')

  const usersWithoutUsername = db.prepare('SELECT id, email FROM users WHERE username IS NULL OR username = \'\'').all()
  const usernameExists = db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id != ?')
  const updateUsername = db.prepare('UPDATE users SET username = ? WHERE id = ?')
  for (const user of usersWithoutUsername) {
    const base = String(user.email || 'user').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 24) || 'user'
    let username = base
    let suffix = 1
    while (usernameExists.get(username, user.id)) {
      username = `${base.slice(0, 24 - String(suffix).length)}${suffix}`
      suffix += 1
    }
    updateUsername.run(username, user.id)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users(username COLLATE NOCASE)')

  addColumnIfMissing('inventory_items', 'purchased_by', "TEXT NOT NULL DEFAULT ''")

  addColumnIfMissing('sessions', 'device_info', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'ip_address', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'created_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('sessions', 'superuser_verified_at', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('sessions', 'last_seen_at', 'INTEGER NOT NULL DEFAULT 0')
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
  addColumnIfMissing('tasks', 'portal_expires_at', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('tasks', 'feedback_expires_at', 'INTEGER NOT NULL DEFAULT 0')

  db.exec("UPDATE users SET can_view_billing = 0, can_delete_records = 0 WHERE role = 'worker'")
  db.exec("UPDATE users SET can_view_billing = 1, can_delete_records = 1 WHERE role IN ('admin', 'superuser')")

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
        status TEXT NOT NULL DEFAULT 'In Action',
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
        CASE WHEN lower(status) = 'done' THEN 'Finished' ELSE 'In Action' END,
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
      ['task_time_logs', `CREATE TABLE task_time_logs (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, started_at TEXT NOT NULL, ended_at TEXT NOT NULL DEFAULT '', duration_seconds INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NOT DEFAULT '')`, 'id, task_id, user_id, started_at, ended_at, duration_seconds, notes'],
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

  const legacySerial = db.prepare('SELECT serial_hash FROM company_registration WHERE id = 1').get()?.serial_hash || null
  let firstCompany = db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()
  if (!firstCompany) {
    const companyName = db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value || 'First company'
    const result = db.prepare('INSERT INTO companies (name, serial_hash) VALUES (?, ?)').run(companyName, legacySerial)
    firstCompany = { id: result.lastInsertRowid }
  } else if (legacySerial) {
    db.prepare('UPDATE companies SET serial_hash = COALESCE(serial_hash, ?) WHERE id = ?')
      .run(legacySerial, firstCompany.id)
  }

  for (const table of tenantTables) {
    addColumnIfMissing(table, 'company_id', `INTEGER DEFAULT ${firstCompany.id}`)
  }

  const assignLegacyRows = db.transaction(() => {
    for (const table of tenantTables) {
      if (table === 'password_reset_requests') {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM users WHERE users.id = ${table}.user_id), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else if (table === 'worker_availability' || table === 'notifications') {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM users WHERE users.id = ${table}.user_id), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else if (table === 'audit_log') {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM users WHERE users.id = ${table}.actor_user_id), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else if (table === 'page_views') {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM users WHERE users.id = ${table}.user_id), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else if (table === 'user_reports') {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM users WHERE users.id = ${table}.submitted_by), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else if (['task_checklists', 'task_time_logs', 'task_photos', 'task_parts'].includes(table)) {
        db.exec(`UPDATE ${table} SET company_id = COALESCE((SELECT company_id FROM tasks WHERE tasks.id = ${table}.task_id), ${firstCompany.id}) WHERE company_id IS NULL`)
      } else {
        db.prepare(`UPDATE ${table} SET company_id = ? WHERE company_id IS NULL`).run(firstCompany.id)
      }
    }

    db.prepare(`
      INSERT OR IGNORE INTO company_settings (company_id, key, value)
      SELECT ?, key, value FROM settings
    `).run(firstCompany.id)
    db.prepare('INSERT OR IGNORE INTO company_settings (company_id, key, value) VALUES (?, ?, ?)')
      .run(firstCompany.id, 'company_name', db.prepare('SELECT name FROM companies WHERE id = ?').get(firstCompany.id).name)
  })
  assignLegacyRows()

  db.exec(`
    UPDATE tasks
    SET status = CASE
      WHEN lower(status) IN ('completed', 'finished', 'done') THEN 'Finished'
      WHEN lower(status) = 'cancelled' THEN 'Cancelled'
      ELSE 'In Action'
    END
    WHERE status NOT IN ('In Action', 'Finished', 'Cancelled')
       OR status IN ('in action', 'finished', 'cancelled');
  `)

  const taskRelationMigrations = [
    {
      table: 'task_parts',
      columns: 'id, task_id, inventory_item_id, item_name, quantity, unit_price, added_by, created_at, company_id',
      createSql: `CREATE TABLE task_parts (
        id INTEGER PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
        item_name TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        unit_price REAL NOT NULL DEFAULT 0,
        added_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        company_id INTEGER DEFAULT ${firstCompany.id}
      )`,
      cleanupSql: 'DELETE FROM task_parts WHERE NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.id = task_parts.task_id AND tasks.company_id = task_parts.company_id)',
    },
    {
      table: 'quotes',
      columns: 'id, task_id, customer_id, title, items, subtotal, tax_rate, total, status, created_by, created_at, company_id',
      createSql: `CREATE TABLE quotes (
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
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        company_id INTEGER DEFAULT ${firstCompany.id}
      )`,
      cleanupSql: "UPDATE quotes SET task_id = NULL WHERE task_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.id = quotes.task_id AND tasks.company_id = quotes.company_id)",
    },
  ]
  const brokenTaskRelations = taskRelationMigrations.filter(({ table }) => (
    db.pragma(`foreign_key_list(${table})`).some((foreignKey) => foreignKey.table === 'tasks_legacy')
  ))
  if (brokenTaskRelations.length) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        for (const { table, columns, createSql } of brokenTaskRelations) {
          db.exec(`DROP INDEX IF EXISTS idx_${table}_company_id`)
          db.exec(`ALTER TABLE ${table} RENAME TO ${table}_legacy_task_fk`)
          db.exec(createSql)
          db.exec(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_legacy_task_fk`)
          db.exec(`DROP TABLE ${table}_legacy_task_fk`)
        }
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }

    for (const { cleanupSql } of brokenTaskRelations) {
      db.exec(cleanupSql)
    }
  }

  for (const table of tenantTables) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_company_id ON ${table}(company_id)`)
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS require_${table}_company_insert
      BEFORE INSERT ON ${table}
      WHEN NEW.company_id IS NULL OR NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
      BEGIN
        SELECT RAISE(ABORT, 'A valid company workspace is required');
      END;
      CREATE TRIGGER IF NOT EXISTS require_${table}_company_update
      BEFORE UPDATE OF company_id ON ${table}
      WHEN NEW.company_id IS NULL OR NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
      BEGIN
        SELECT RAISE(ABORT, 'A valid company workspace is required');
      END;
    `)
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_last_seen_at ON sessions(last_seen_at)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_page_views_company_created ON page_views(company_id, created_at)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_user_reports_company_created ON user_reports(company_id, created_at)')

  addColumnIfMissing('companies', 'serial_hash', 'TEXT')
  addColumnIfMissing('companies', 'active', 'INTEGER NOT NULL DEFAULT 1')
  addColumnIfMissing('companies', 'slug', 'TEXT')
  addColumnIfMissing('companies', 'plan_source', "TEXT NOT NULL DEFAULT 'invited'")
  addColumnIfMissing('companies', 'plan', "TEXT NOT NULL DEFAULT 'managed'")
  addColumnIfMissing('companies', 'source', "TEXT NOT NULL DEFAULT 'invited' CHECK (source IN ('invited', 'self_signup'))")
  addColumnIfMissing('companies', 'status', "TEXT NOT NULL DEFAULT 'active'")
  addColumnIfMissing('companies', 'trial_ends_at', 'TEXT')
  addColumnIfMissing('companies', 'subscription_period', "TEXT CHECK (subscription_period IN ('1m', '3m', '6m', '12m') OR subscription_period IS NULL)")
  addColumnIfMissing('companies', 'current_period_ends_at', 'TEXT')
  addColumnIfMissing('companies', 'subscription_status', 'TEXT')
  addColumnIfMissing('companies', 'seat_limit', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing('companies', 'brand_color', "TEXT NOT NULL DEFAULT '#14151A'")
  addColumnIfMissing('companies', 'logo_data_url', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('companies', 'support_contact_name', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('companies', 'support_contact_link', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('companies', 'status_changed_at', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing('companies', 'created_by', 'INTEGER REFERENCES users(id)')
  addColumnIfMissing('companies', 'created_at', "TEXT NOT NULL DEFAULT ''")

  db.exec("UPDATE companies SET plan_source = 'invited' WHERE plan_source IS NULL OR plan_source = ''")
  db.exec("UPDATE companies SET status = 'active' WHERE status IS NULL OR status = ''")
  db.exec("UPDATE companies SET status_changed_at = datetime('now') WHERE status_changed_at IS NULL OR status_changed_at = ''")
  db.exec("UPDATE companies SET created_at = datetime('now') WHERE created_at IS NULL OR created_at = ''")

  migrateCompanyPlanModel()

  db.exec(`
    CREATE TRIGGER IF NOT EXISTS prevent_company_delete
    BEFORE DELETE ON companies
    BEGIN
      SELECT RAISE(ABORT, 'Company workspaces cannot be deleted; deactivate them instead');
    END;
    CREATE TRIGGER IF NOT EXISTS prevent_company_id_change
    BEFORE UPDATE OF id ON companies
    WHEN NEW.id != OLD.id
    BEGIN
      SELECT RAISE(ABORT, 'Company workspace ids cannot be changed');
    END;
    CREATE TRIGGER IF NOT EXISTS prevent_superuser_company_deactivation
    BEFORE UPDATE OF active ON companies
    WHEN NEW.active = 0 AND EXISTS (
      SELECT 1 FROM users WHERE company_id = OLD.id AND role = 'superuser'
    )
    BEGIN
      SELECT RAISE(ABORT, 'The platform superuser workspace cannot be deactivated');
    END;
  `)

  const slugBase = (name) => String(name || 'company').trim().toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'company'
  const used = new Set()
  for (const company of db.prepare('SELECT id, name, slug FROM companies').all()) {
    let slug = company.slug || slugBase(company.name)
    if (used.has(slug)) {
      let suffix = 2
      while (used.has(`${slugBase(company.name)}-${suffix}`)) suffix += 1
      slug = `${slugBase(company.name)}-${suffix}`
    }
    used.add(slug)
    db.prepare('UPDATE companies SET slug = ? WHERE id = ?').run(slug, company.id)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS companies_slug_unique ON companies(slug)')
}

export const getDefaultCompanyId = () => db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()?.id || null

export const getSettingsMap = (companyId = getDefaultCompanyId()) => {
  if (!companyId) return {}
  const rows = db.prepare('SELECT key, value FROM company_settings WHERE company_id = ?').all(companyId)
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

export const getPublicSettings = (companyId = getDefaultCompanyId()) => {
  const map = getSettingsMap(companyId)
  return Object.fromEntries(['company_name', 'brand_color', 'company_logo', 'company_address', 'company_tax_id', 'currency']
    .filter((key) => key in map)
    .map((key) => [key, map[key]]))
}

export const getRoleSettings = (companyId, role) => {
  if (role === 'worker') return getPublicSettings(companyId)
  const map = getSettingsMap(companyId)
  const result = getPublicSettings(companyId)
  for (const key of ['webhook_url', 'webhook_events']) if (key in map) result[key] = map[key]
  result.smtp_pass_set = Boolean(map.smtp_pass)
  return result
}
