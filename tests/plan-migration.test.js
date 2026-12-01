import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'taskit-plan-migration-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
const legacyDatabase = new DatabaseSync(databasePath)
legacyDatabase.exec(`
  CREATE TABLE companies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    serial_hash TEXT UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    slug TEXT,
    plan_source TEXT NOT NULL DEFAULT 'invited' CHECK (plan_source IN ('invited', 'self_serve')),
    plan TEXT NOT NULL DEFAULT 'partner' CHECK (plan IN ('partner', 'trial', 'starter', 'team', 'business')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'expired', 'suspended')),
    trial_ends_at TEXT,
    seat_limit INTEGER NOT NULL DEFAULT 0,
    brand_color TEXT NOT NULL DEFAULT '#14151A',
    logo_data_url TEXT NOT NULL DEFAULT '',
    support_contact_name TEXT NOT NULL DEFAULT '',
    support_contact_link TEXT NOT NULL DEFAULT '',
    status_changed_at TEXT NOT NULL DEFAULT '',
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE company_test_records (
    id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id)
  );
`)
legacyDatabase.prepare(
  'INSERT INTO companies (id, name, plan_source, plan, status, seat_limit) VALUES (?, ?, ?, ?, ?, ?)',
).run(1, 'Legacy First Workspace', 'invited', 'partner', 'active', 0)
legacyDatabase.prepare(
  'INSERT INTO companies (id, name, plan_source, plan, status, seat_limit) VALUES (?, ?, ?, ?, ?, ?)',
).run(2, 'Legacy Second Workspace', 'self_serve', 'business', 'active', 25)
legacyDatabase.prepare('INSERT INTO company_test_records (id, company_id) VALUES (?, ?)').run(1, 1)
legacyDatabase.prepare('INSERT INTO company_test_records (id, company_id) VALUES (?, ?)').run(2, 2)
legacyDatabase.close()

process.env.TASKIT_DATABASE_PATH = databasePath
const { db, initDb } = await import('../server/db.js')

test('migrates existing companies to managed while preserving workspace records', async (context) => {
  context.after(async () => {
    db.close()
    await rm(temporaryDirectory, { recursive: true, force: true })
  })

  initDb()

  assert.deepEqual(db.prepare(
    'SELECT id, name, plan, source, plan_source, seat_limit FROM companies ORDER BY id',
  ).all().map((row) => ({ ...row })), [
    { id: 1, name: 'Legacy First Workspace', plan: 'managed', source: 'invited', plan_source: 'invited', seat_limit: 0 },
    { id: 2, name: 'Legacy Second Workspace', plan: 'managed', source: 'invited', plan_source: 'self_serve', seat_limit: 25 },
  ])
  assert.deepEqual(db.prepare('SELECT id, company_id FROM company_test_records ORDER BY id').all().map((row) => ({ ...row })), [
    { id: 1, company_id: 1 },
    { id: 2, company_id: 2 },
  ])

  const companyForeignKey = db.pragma('foreign_key_list(company_test_records)')
    .find((foreignKey) => foreignKey.from === 'company_id')
  assert.equal(companyForeignKey.table, 'companies')
  const companyColumns = db.pragma('table_info(companies)').map(({ name }) => name)
  assert.ok([
    'plan',
    'source',
    'trial_ends_at',
    'subscription_period',
    'current_period_ends_at',
    'subscription_status',
  ].every((column) => companyColumns.includes(column)))

  db.prepare("UPDATE companies SET plan = 'trial' WHERE id = 1").run()
  db.prepare("UPDATE companies SET plan = 'active', subscription_period = '12m' WHERE id = 2").run()
  assert.deepEqual(db.prepare('SELECT plan, subscription_period FROM companies ORDER BY id').all().map((row) => ({ ...row })), [
    { plan: 'trial', subscription_period: null },
    { plan: 'active', subscription_period: '12m' },
  ])
  for (const plan of ['managed', 'trial', 'active', 'expired']) {
    db.prepare('UPDATE companies SET plan = ? WHERE id = 1').run(plan)
  }
  assert.throws(() => db.prepare("UPDATE companies SET plan = 'partner' WHERE id = 1").run())
  initDb()
  assert.equal(db.prepare('SELECT plan FROM companies WHERE id = 1').get().plan, 'expired')
})
