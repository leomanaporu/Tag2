import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { openDatabase } from '../server/db.js'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taskit-auth-workflows-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
const ownerEmail = 'owner@auth-workflows.test'
const ownerPassword = 'Owner-password-123!'
const legacySerial = 'legacy-first-workspace-serial'
const legacySerialHash = crypto.createHash('sha256').update(legacySerial).digest('hex')
let server
let baseUrl

const legacyDatabase = openDatabase(databasePath)
legacyDatabase.pragma('foreign_keys = OFF')
legacyDatabase.exec(`
  CREATE TABLE users (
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
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_info TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE company_registration (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    serial_hash TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    billing_address TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    customer TEXT NOT NULL,
    location TEXT NOT NULL,
    fee REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Scheduled',
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE tasks_legacy (id INTEGER PRIMARY KEY);
  CREATE TABLE task_parts (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks_legacy(id) ON DELETE CASCADE,
    inventory_item_id INTEGER,
    item_name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    unit_price REAL NOT NULL DEFAULT 0,
    added_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE quotes (
    id INTEGER PRIMARY KEY,
    task_id INTEGER REFERENCES tasks_legacy(id) ON DELETE SET NULL,
    customer_id INTEGER,
    title TEXT NOT NULL,
    items TEXT NOT NULL DEFAULT '[]',
    subtotal REAL NOT NULL DEFAULT 0,
    tax_rate REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Draft',
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`)
legacyDatabase.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('company_name', 'Legacy First Workspace')
legacyDatabase.prepare('INSERT INTO company_registration (id, serial_hash) VALUES (1, ?)').run(legacySerialHash)
legacyDatabase.prepare('INSERT INTO customers (name, email) VALUES (?, ?)').run('Migrated First Workspace Customer', 'migrated@auth-workflows.test')
legacyDatabase.prepare('INSERT INTO tasks_legacy (id) VALUES (999)').run()
legacyDatabase.prepare('INSERT INTO task_parts (id, task_id, item_name) VALUES (1, 999, ?)').run('Orphaned legacy task part')
legacyDatabase.prepare('INSERT INTO quotes (id, task_id, title) VALUES (1, 999, ?)').run('Legacy quote without a task')
legacyDatabase.exec('DROP TABLE tasks_legacy')
legacyDatabase.close()

const getAvailablePort = async () => {
  const listener = net.createServer()
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolve)
  })
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()))
  return port
}

const post = (route, body, session = '') => fetch(`${baseUrl}${route}`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(session ? { cookie: session } : {}),
  },
  body: JSON.stringify(body),
})

const apiRequest = (method, route, body, session = '') => fetch(`${baseUrl}${route}`, {
  method,
  headers: {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...(session ? { cookie: session } : {}),
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const sessionFrom = (response) => response.headers.get('set-cookie')?.split(';', 1)[0] || ''

before(async () => {
  const port = await getAvailablePort()
  baseUrl = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      TASKIT_DATABASE_PATH: databasePath,
      TASKIT_APP_ORIGIN: baseUrl,
      TASKIT_SUPERUSER_EMAIL: ownerEmail,
      TASKIT_SUPERUSER_PASSWORD: ownerPassword,
      TASKIT_SUPERUSER_NAME: 'Test Owner',
      TASKIT_SUPERUSER_ENTRANCE_PASSWORD: '',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  server.stderr.on('data', (chunk) => process.stderr.write(chunk))

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error('TaskIT API exited before starting.')
    try {
      await fetch(`${baseUrl}/api/auth/me`, { signal: AbortSignal.timeout(500) })
      return
    } catch {
      await delay(100)
    }
  }
  throw new Error('TaskIT API did not start.')
})

after(async () => {
  if (server && server.exitCode === null) {
    server.kill()
    await new Promise((resolve) => server.once('exit', resolve))
  }
  await fs.rm(temporaryDirectory, { recursive: true, force: true })
})

test('company registration, admin approval, recovery, and superuser reauthentication', async () => {
  const migrationDatabase = openDatabase(databasePath, { readOnly: true })
  const taskPartForeignKey = migrationDatabase.pragma('foreign_key_list(task_parts)')
    .find((foreignKey) => foreignKey.from === 'task_id')
  const quoteTaskForeignKey = migrationDatabase.pragma('foreign_key_list(quotes)')
    .find((foreignKey) => foreignKey.from === 'task_id')
  assert.equal(taskPartForeignKey.table, 'tasks')
  assert.equal(taskPartForeignKey.on_delete, 'CASCADE')
  assert.equal(quoteTaskForeignKey.table, 'tasks')
  assert.equal(quoteTaskForeignKey.on_delete, 'SET NULL')
  assert.equal(migrationDatabase.prepare('SELECT COUNT(*) AS count FROM task_parts').get().count, 0)
  assert.equal(migrationDatabase.prepare('SELECT task_id FROM quotes WHERE id = 1').get().task_id, null)
  migrationDatabase.close()

  const ownerLogin = await post('/api/auth/login', { email: ownerEmail, password: ownerPassword })
  assert.equal(ownerLogin.status, 200, await ownerLogin.clone().text())
  const ownerSession = sessionFrom(ownerLogin)
  assert.ok(ownerSession)

  const lockedData = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: ownerSession } })
  assert.equal(lockedData.status, 403)
  assert.equal((await lockedData.json()).code, 'SUPERUSER_REAUTH_REQUIRED')
  const lockedDatabase = await apiRequest('GET', '/api/admin/db/tables', undefined, ownerSession)
  assert.equal(lockedDatabase.status, 403)
  assert.equal((await lockedDatabase.json()).code, 'SUPERUSER_REAUTH_REQUIRED')

  const ownerReauth = await post('/api/auth/reauth', { password: ownerPassword }, ownerSession)
  assert.equal(ownerReauth.status, 200)

  const inviteCreate = await post('/api/admin/company-invites', { companyName: 'Invited Partner One', expiryDays: 7, note: 'Personal client invite' }, ownerSession)
  assert.equal(inviteCreate.status, 201, await inviteCreate.clone().text())
  const inviteCreated = await inviteCreate.json()
  const inviteToken = new URL(inviteCreated.link).pathname.split('/').pop()
  const inviteValidation = await fetch(`${baseUrl}/api/public/invite/${encodeURIComponent(inviteToken)}`)
  assert.equal(inviteValidation.status, 200)
  assert.deepEqual(await inviteValidation.json(), { valid: true, companyName: 'Invited Partner One' })

  const weakInviteAccept = await post(`/api/public/invite/${encodeURIComponent(inviteToken)}/accept`, { name: 'Partner Admin', email: 'partner-admin@invite.test', password: 'short' })
  assert.equal(weakInviteAccept.status, 400)
  const inviteAccept = await post(`/api/public/invite/${encodeURIComponent(inviteToken)}/accept`, { name: 'Partner Admin', email: 'partner-admin@invite.test', password: 'Partner-admin-password-123!' })
  assert.equal(inviteAccept.status, 201, await inviteAccept.clone().text())
  const reusedInvite = await post(`/api/public/invite/${encodeURIComponent(inviteToken)}/accept`, { name: 'Reuse Attempt', email: 'reuse@invite.test', password: 'Reuse-password-123!' })
  assert.equal(reusedInvite.status, 404)

  const revokedCreate = await post('/api/admin/company-invites', { companyName: 'Revoked Partner', expiryDays: 7 }, ownerSession)
  assert.equal(revokedCreate.status, 201)
  const revokedCreated = await revokedCreate.json()
  const revokedToken = new URL(revokedCreated.link).pathname.split('/').pop()
  const revokeResponse = await post(`/api/admin/company-invites/${revokedCreated.invite.id}/revoke`, {}, ownerSession)
  assert.equal(revokeResponse.status, 200)
  assert.equal((await fetch(`${baseUrl}/api/public/invite/${encodeURIComponent(revokedToken)}`)).status, 404)

  const migratedSettings = await fetch(`${baseUrl}/api/settings`, { headers: { cookie: ownerSession } }).then((response) => response.json())
  assert.equal(migratedSettings.settings.company_name, 'Legacy First Workspace')
  const legacySerialRegistration = await post('/api/auth/register', {
    name: 'Legacy Serial Worker',
    email: 'legacy-worker@auth-workflows.test',
    password: 'Worker-password-123!',
    companySerial: legacySerial,
  })
  assert.equal(legacySerialRegistration.status, 201)

  const ownerCannotCreateWorker = await post('/api/users', {
    name: 'Owner Created Worker',
    email: 'direct-worker@auth-workflows.test',
    password: 'Worker-password-123!',
    role: 'worker',
  }, ownerSession)
  assert.equal(ownerCannotCreateWorker.status, 403)

  const serialResponse = await post('/api/company/serial', {}, ownerSession)
  assert.equal(serialResponse.status, 201)
  const companySerial = (await serialResponse.json()).serial
  assert.equal(typeof companySerial, 'string')
  assert.ok(companySerial.length >= 32)
  const invalidatedLegacySerialRegistration = await post('/api/auth/register', {
    name: 'Invalidated Serial Worker',
    email: 'invalidated-worker@auth-workflows.test',
    password: 'Worker-password-123!',
    companySerial: legacySerial,
  })
  assert.equal(invalidatedLegacySerialRegistration.status, 400)

  const adminPassword = 'Admin-password-123!'
  const adminCreate = await post('/api/users', {
    name: 'Company Admin',
    email: 'admin@auth-workflows.test',
    password: adminPassword,
    role: 'admin',
  }, ownerSession)
  assert.equal(adminCreate.status, 201)

  const invalidSerialRegistration = await post('/api/auth/register', {
    name: 'Invalid Serial Worker',
    email: 'invalid-worker@auth-workflows.test',
    password: 'Worker-password-123!',
    companySerial: 'not-the-company-serial',
  })
  assert.equal(invalidSerialRegistration.status, 400)

  const registration = await post('/api/auth/register', {
    name: 'Field Worker',
    email: 'worker@auth-workflows.test',
    password: 'Worker-password-123!',
    companySerial,
  })
  assert.equal(registration.status, 201)
  const pendingLogin = await post('/api/auth/login', {
    email: 'worker@auth-workflows.test',
    password: 'Worker-password-123!',
  })
  assert.equal(pendingLogin.status, 403)

  const ownerCannotApprove = await post('/api/admin/worker-requests/999/approve', {}, ownerSession)
  assert.equal(ownerCannotApprove.status, 403)

  const adminLogin = await post('/api/auth/login', {
    email: 'admin@auth-workflows.test',
    password: adminPassword,
  })
  assert.equal(adminLogin.status, 200)
  const adminSession = sessionFrom(adminLogin)
  const adminCannotCreateAdmin = await post('/api/users', {
    name: 'Extra Admin',
    email: 'extra-admin@auth-workflows.test',
    password: 'Admin-password-123!',
    role: 'admin',
  }, adminSession)
  assert.equal(adminCannotCreateAdmin.status, 403)

  const adminCannotRotateSerial = await post('/api/company/serial', {}, adminSession)
  assert.equal(adminCannotRotateSerial.status, 403)
  const adminUserList = await fetch(`${baseUrl}/api/users`, { headers: { cookie: adminSession } }).then((response) => response.json())
  const ownerAccount = adminUserList.users.find((user) => user.role === 'superuser')
  assert.ok(ownerAccount)
  const adminCannotResetOwner = await post(`/api/users/${ownerAccount.id}/reset-password`, {}, adminSession)
  assert.equal(adminCannotResetOwner.status, 404)

  const ownerRecoveryRequest = await post('/api/auth/password-reset-request', { email: ownerEmail })
  assert.equal(ownerRecoveryRequest.status, 200)
  const noOwnerRecoveryResponse = await fetch(`${baseUrl}/api/admin/password-reset-requests`, { headers: { cookie: adminSession } })
  assert.equal(noOwnerRecoveryResponse.status, 200, await noOwnerRecoveryResponse.clone().text())
  const noOwnerRecoveryRequest = await noOwnerRecoveryResponse.json()
  assert.equal(noOwnerRecoveryRequest.requests.length, 0)

  const requests = await fetch(`${baseUrl}/api/admin/worker-requests`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.equal(requests.requests.length, 2)
  for (const request of requests.requests) {
    const approval = await post(`/api/admin/worker-requests/${request.id}/approve`, {}, adminSession)
    assert.equal(approval.status, 200)
  }

  const firstCustomerResponse = await post('/api/customers', {
    name: 'First Workspace Customer',
    email: 'first-customer@auth-workflows.test',
  }, adminSession)
  assert.equal(firstCustomerResponse.status, 201)
  const firstCustomer = (await firstCustomerResponse.json()).customer
  const migratedCustomers = await fetch(`${baseUrl}/api/customers`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  const migratedCustomer = migratedCustomers.customers.find((customer) => customer.name === 'Migrated First Workspace Customer')
  assert.ok(migratedCustomer)
  const firstTaskResponse = await post('/api/tasks', {
    date: '2026-01-15',
    customer: firstCustomer.name,
    customer_id: firstCustomer.id,
    location: 'First Workspace',
  }, adminSession)
  assert.equal(firstTaskResponse.status, 201, await firstTaskResponse.clone().text())

  const secondCompanyResponse = await post('/api/admin/companies', {
    companyName: 'Second Workspace',
    adminName: 'Second Workspace Admin',
    adminEmail: 'admin@second-workspace.test',
  }, ownerSession)
  assert.equal(secondCompanyResponse.status, 201, await secondCompanyResponse.clone().text())
  const secondCompany = await secondCompanyResponse.json()
  assert.notEqual(secondCompany.serial, companySerial)
  const listedCompanies = await fetch(`${baseUrl}/api/admin/companies`, { headers: { cookie: ownerSession } })
    .then((response) => response.json())
  assert.ok(listedCompanies.companies.some((company) => company.id === secondCompany.company.id))

  const secondRegistration = await post('/api/auth/register', {
    name: 'Second Workspace Worker',
    email: 'worker@second-workspace.test',
    password: 'Worker-password-456!',
    companySerial: secondCompany.serial,
  })
  assert.equal(secondRegistration.status, 201)
  const secondAdminLogin = await post('/api/auth/login', {
    email: 'admin@second-workspace.test',
    password: secondCompany.temporaryPassword,
  })
  assert.equal(secondAdminLogin.status, 200)
  const secondAdminSession = sessionFrom(secondAdminLogin)
  assert.equal((await secondAdminLogin.json()).user.must_change_password, true)
  const secondAdminLocked = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: secondAdminSession } })
  assert.equal(secondAdminLocked.status, 403)
  const secondAdminPasswordChange = await post('/api/auth/change-password', {
    currentPassword: secondCompany.temporaryPassword,
    newPassword: 'Second-admin-new-password-456!',
  }, secondAdminSession)
  assert.equal(secondAdminPasswordChange.status, 200)

  const isolatedTasks = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: secondAdminSession } })
    .then((response) => response.json())
  assert.equal(isolatedTasks.tasks.length, 0)
  const secondCustomerResponse = await post('/api/customers', {
    name: 'Second Workspace Customer',
    email: 'second-customer@auth-workflows.test',
  }, secondAdminSession)
  assert.equal(secondCustomerResponse.status, 201)
  const secondCustomer = (await secondCustomerResponse.json()).customer
  const secondTaskResponse = await post('/api/tasks', {
    date: '2026-01-16',
    customer: secondCustomer.name,
    customer_id: secondCustomer.id,
    location: 'Second Workspace',
  }, secondAdminSession)
  assert.equal(secondTaskResponse.status, 201)
  const secondTask = (await secondTaskResponse.json()).task
  const secondWorkspaceTasks = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: secondAdminSession } })
    .then((response) => response.json())
  assert.equal(secondWorkspaceTasks.tasks.length, 1)
  assert.equal(secondWorkspaceTasks.tasks[0].id, secondTask.id)
  const firstWorkspaceTasks = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.equal(firstWorkspaceTasks.tasks.length, 1)
  assert.equal(firstWorkspaceTasks.tasks[0].id, (await firstTaskResponse.json()).task.id)
  const firstWorkspaceCustomers = await fetch(`${baseUrl}/api/customers`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.deepEqual(new Set(firstWorkspaceCustomers.customers.map((customer) => customer.id)), new Set([firstCustomer.id, migratedCustomer.id]))
  const secondWorkspaceCustomers = await fetch(`${baseUrl}/api/customers`, { headers: { cookie: secondAdminSession } })
    .then((response) => response.json())
  assert.deepEqual(secondWorkspaceCustomers.customers.map((customer) => customer.id), [secondCustomer.id])
  const crossCompanyCustomerHistory = await fetch(`${baseUrl}/api/customers/${secondCustomer.id}/history`, {
    headers: { cookie: adminSession },
  })
  assert.equal(crossCompanyCustomerHistory.status, 404)
  const crossCompanyTaskCustomer = await post('/api/tasks', {
    date: '2026-01-17',
    customer: firstCustomer.name,
    customer_id: firstCustomer.id,
    location: 'Cross-company attempt',
  }, secondAdminSession)
  assert.equal(crossCompanyTaskCustomer.status, 404)

  const secondAdminRequests = await fetch(`${baseUrl}/api/admin/worker-requests`, { headers: { cookie: secondAdminSession } })
    .then((response) => response.json())
  assert.equal(secondAdminRequests.requests.length, 1)
  const secondWorkerId = secondAdminRequests.requests[0].id
  const firstAdminCannotApproveSecondWorker = await post(`/api/admin/worker-requests/${secondWorkerId}/approve`, {}, adminSession)
  assert.equal(firstAdminCannotApproveSecondWorker.status, 404)
  const secondWorkerApproval = await post(`/api/admin/worker-requests/${secondWorkerId}/approve`, {}, secondAdminSession)
  assert.equal(secondWorkerApproval.status, 200)
  const secondWorkerLogin = await post('/api/auth/login', {
    email: 'worker@second-workspace.test',
    password: 'Worker-password-456!',
  })
  assert.equal(secondWorkerLogin.status, 200)
  const secondWorkerMe = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie: sessionFrom(secondWorkerLogin) },
  }).then((response) => response.json())
  assert.equal(secondWorkerMe.user.company_id, secondCompany.company.id)

  const workerLogin = await post('/api/auth/login', {
    email: 'worker@auth-workflows.test',
    password: 'Worker-password-123!',
  })
  assert.equal(workerLogin.status, 200)
  const workerSession = sessionFrom(workerLogin)
  const companyUsers = await fetch(`${baseUrl}/api/users`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  const registeredWorker = companyUsers.users.find((user) => user.email === 'worker@auth-workflows.test')
  assert.ok(registeredWorker)

  const today = new Date().toISOString().slice(0, 10)
  const todayTaskResponse = await post('/api/tasks', {
    date: today,
    customer: 'Today Assignment Customer',
    location: 'Today Assignment Location',
    fee: 88,
    scheduled_start: '10:00',
    scheduled_end: '11:00',
    assigned_to: registeredWorker.id,
  }, adminSession)
  assert.equal(todayTaskResponse.status, 201)
  const todayTask = (await todayTaskResponse.json()).task
  assert.equal(todayTask.status, 'In Action')
  const peerWorkerPassword = 'Peer-worker-password-123!'
  const peerWorkerResponse = await post('/api/users', {
    name: 'Peer Worker',
    email: 'peer-worker@auth-workflows.test',
    password: peerWorkerPassword,
    role: 'worker',
  }, adminSession)
  assert.equal(peerWorkerResponse.status, 201)
  const peerWorkerLogin = await post('/api/auth/login', {
    email: 'peer-worker@auth-workflows.test',
    password: peerWorkerPassword,
  })
  assert.equal(peerWorkerLogin.status, 200)
  const peerWorkerSession = sessionFrom(peerWorkerLogin)
  const deniedTaskRequests = [
    ['POST', `/api/tasks/${todayTask.id}/checklists`, {}],
    ['PATCH', `/api/tasks/${todayTask.id}/checklists/1`, {}],
    ['POST', `/api/tasks/${todayTask.id}/clock-in`, {}],
    ['POST', `/api/tasks/${todayTask.id}/clock-out`, {}],
    ['POST', `/api/tasks/${todayTask.id}/photos`, {}],
    ['POST', `/api/tasks/${todayTask.id}/parts`, {}],
    ['POST', `/api/tasks/${todayTask.id}/signature`, {}],
    ['POST', `/api/tasks/${todayTask.id}/checkin`, {}],
    ['GET', `/api/tasks/${todayTask.id}/invoice`, undefined],
  ]
  for (const [method, route, body] of deniedTaskRequests) {
    const response = await apiRequest(method, route, body, peerWorkerSession)
    assert.equal(response.status, 403, `${method} ${route} should be denied`)
  }
  const dashboardResponse = await fetch(`${baseUrl}/api/analytics/dashboard`, { headers: { cookie: adminSession } })
  const dashboard = await dashboardResponse.json()
  assert.equal(dashboardResponse.status, 200, JSON.stringify(dashboard))
  assert.ok(dashboard.todayAssignments.some((assignment) => (
    assignment.id === todayTask.id
    && assignment.assignee_name === 'Field Worker'
    && assignment.customer === 'Today Assignment Customer'
    && assignment.fee === 88
    && assignment.location === 'Today Assignment Location'
  )))
  const finishedTaskResponse = await apiRequest('PATCH', `/api/tasks/${todayTask.id}`, { status: 'Finished' }, adminSession)
  assert.equal(finishedTaskResponse.status, 200)

  const reportResponse = await post('/api/reports', {
    type: 'bug',
    subject: 'Test report visibility',
    description: 'A focused integration test report.',
  }, workerSession)
  assert.equal(reportResponse.status, 201)
  const workerReports = await fetch(`${baseUrl}/api/reports`, { headers: { cookie: workerSession } })
    .then((response) => response.json())
  assert.equal(workerReports.reports.length, 1)
  const adminReports = await fetch(`${baseUrl}/api/reports`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.ok(adminReports.reports.some((report) => report.subject === 'Test report visibility'))
  const secondCompanyReports = await fetch(`${baseUrl}/api/reports`, { headers: { cookie: secondAdminSession } })
    .then((response) => response.json())
  assert.equal(secondCompanyReports.reports.length, 0)
  const ownerReports = await fetch(`${baseUrl}/api/reports`, { headers: { cookie: ownerSession } })
    .then((response) => response.json())
  assert.ok(ownerReports.reports.some((report) => report.subject === 'Test report visibility' && report.company_name === 'Legacy First Workspace'))
  const pageViewResponse = await post('/api/analytics/page-view', { page: 'Dashboard' }, adminSession)
  assert.equal(pageViewResponse.status, 201)
  const invalidPageView = await post('/api/analytics/page-view', { page: 'Unknown page' }, adminSession)
  assert.equal(invalidPageView.status, 400)

  const databaseAdminRoutes = [
    { method: 'GET', route: '/api/admin/db/metrics' },
    { method: 'GET', route: '/api/admin/db/tables' },
    { method: 'GET', route: '/api/admin/db/tables/users' },
    { method: 'POST', route: '/api/admin/db/tables/inventory_items/rows', body: { row: { name: 'Blocked row' } } },
    { method: 'PUT', route: '/api/admin/db/tables/users/rows/1', body: { row: { name: 'Blocked update' } } },
    { method: 'DELETE', route: '/api/admin/db/tables/users/rows/1', body: { confirmDelete: true } },
    { method: 'POST', route: '/api/admin/db/query', body: { sql: 'SELECT 1' } },
    { method: 'GET', route: '/api/admin/db/backup' },
  ]
  for (const session of [adminSession, workerSession]) {
    for (const route of databaseAdminRoutes) {
      const response = await apiRequest(route.method, route.route, route.body, session)
      assert.equal(response.status, 403, `${route.method} ${route.route} should be superuser-only`)
    }
  }

  const tablesResponse = await apiRequest('GET', '/api/admin/db/tables', undefined, ownerSession)
  assert.equal(tablesResponse.status, 200)
  const { tables } = await tablesResponse.json()
  assert.ok(tables.some((table) => table.name === 'users' && table.rowCount >= 3 && table.columns.some((column) => column.name === 'password_hash')))
  const metricsResponse = await apiRequest('GET', '/api/admin/db/metrics', undefined, ownerSession)
  assert.equal(metricsResponse.status, 200)
  const { metrics } = await metricsResponse.json()
  assert.ok(metrics.websiteViews >= 1)
  assert.ok(metrics.logins >= 3)
  assert.ok(metrics.workerAccounts >= 1)
  assert.ok(metrics.adminAccounts >= 2)
  assert.ok(metrics.onlineAccounts >= 1)
  const protectedCompanyDelete = await apiRequest(
    'DELETE',
    `/api/admin/db/tables/companies/rows/${secondCompany.company.id}`,
    { confirmDelete: true },
    ownerSession,
  )
  assert.equal(protectedCompanyDelete.status, 403)
  const protectedWorkspaceDeactivation = await apiRequest('POST', '/api/admin/db/query', {
    sql: 'UPDATE companies SET active = 0 WHERE id = 1',
    confirmWrite: true,
  }, ownerSession)
  assert.equal(protectedWorkspaceDeactivation.status, 400)

  const userRowsResponse = await apiRequest('GET', '/api/admin/db/tables/users?limit=100', undefined, ownerSession)
  assert.equal(userRowsResponse.status, 200)
  const userRows = await userRowsResponse.json()
  const listedOwner = userRows.rows.find((row) => row.id === ownerAccount.id)
  assert.ok(listedOwner)
  assert.equal(listedOwner.password_hash, '[REDACTED]')
  const blockedTableSelfDemotion = await apiRequest('PUT', `/api/admin/db/tables/users/rows/${ownerAccount.id}`, {
    row: { role: 'admin' },
  }, ownerSession)
  assert.equal(blockedTableSelfDemotion.status, 403)
  const blockedTableSelfDeletion = await apiRequest('DELETE', `/api/admin/db/tables/users/rows/${ownerAccount.id}`, {
    confirmDelete: true,
  }, ownerSession)
  assert.equal(blockedTableSelfDeletion.status, 403)

  const sessionRowsResponse = await apiRequest('GET', '/api/admin/db/tables/sessions?limit=100', undefined, ownerSession)
  assert.equal(sessionRowsResponse.status, 200)
  const sessionRows = await sessionRowsResponse.json()
  assert.ok(sessionRows.rows.length > 0)
  assert.ok(sessionRows.rows.every((row) => row.token_hash === '[REDACTED]'))

  const queryResponse = await apiRequest('POST', '/api/admin/db/query', { sql: 'SELECT 1 AS value' }, ownerSession)
  assert.equal(queryResponse.status, 200)
  assert.deepEqual((await queryResponse.json()).rows, [{ value: 1 }])
  const withQueryResponse = await apiRequest('POST', '/api/admin/db/query', {
    sql: 'WITH result AS (SELECT 2 AS value) SELECT value FROM result',
  }, ownerSession)
  assert.equal(withQueryResponse.status, 200)
  assert.deepEqual((await withQueryResponse.json()).rows, [{ value: 2 }])

  const unconfirmedWrite = await apiRequest('POST', '/api/admin/db/query', {
    sql: "INSERT INTO settings (key, value) VALUES ('database_inspector_test', 'ok')",
  }, ownerSession)
  assert.equal(unconfirmedWrite.status, 400)
  const auditResponse = await apiRequest('GET', '/api/audit-log', undefined, ownerSession)
  const auditEntries = (await auditResponse.json()).logs
  assert.ok(auditEntries.some((entry) => entry.action === 'database.admin.request.failed' && entry.target_type === 'database'))
  const confirmedWrite = await apiRequest('POST', '/api/admin/db/query', {
    sql: "INSERT INTO settings (key, value) VALUES ('database_inspector_test', 'ok')",
    confirmWrite: true,
  }, ownerSession)
  assert.equal(confirmedWrite.status, 200)
  const blockedSelfDemotion = await apiRequest('POST', '/api/admin/db/query', {
    sql: `UPDATE users SET role = 'admin' WHERE id = ${ownerAccount.id}`,
    confirmWrite: true,
  }, ownerSession)
  assert.equal(blockedSelfDemotion.status, 403)
  const cleanupQuery = await apiRequest('POST', '/api/admin/db/query', {
    sql: "DELETE FROM settings WHERE key = 'database_inspector_test'",
    confirmWrite: true,
  }, ownerSession)
  assert.equal(cleanupQuery.status, 200)

  const createdRow = await apiRequest('POST', '/api/admin/db/tables/inventory_items/rows', {
    row: { name: 'Inspector test equipment', quantity: 2, unit_cost: 3.5, purchased_by: 'QA' },
  }, ownerSession)
  assert.equal(createdRow.status, 201)
  const createdId = (await createdRow.json()).id
  const updateRow = await apiRequest('PUT', `/api/admin/db/tables/inventory_items/rows/${createdId}`, {
    row: { unit_cost: 4.5 },
  }, ownerSession)
  assert.equal(updateRow.status, 200)
  const searchedRows = await apiRequest(
    'GET',
    '/api/admin/db/tables/inventory_items?limit=1&search=Inspector%20test%20equipment&sortBy=name&sortDir=desc',
    undefined,
    ownerSession,
  )
  assert.equal(searchedRows.status, 200)
  const searchResults = await searchedRows.json()
  assert.equal(searchResults.total, 1)
  assert.equal(searchResults.rows[0].unit_cost, 4.5)
  const deleteWithoutConfirmation = await apiRequest('DELETE', `/api/admin/db/tables/inventory_items/rows/${createdId}`, {}, ownerSession)
  assert.equal(deleteWithoutConfirmation.status, 400)
  const deleteRow = await apiRequest('DELETE', `/api/admin/db/tables/inventory_items/rows/${createdId}`, {
    confirmDelete: true,
  }, ownerSession)
  assert.equal(deleteRow.status, 200)

  const backupResponse = await apiRequest('GET', '/api/admin/db/backup', undefined, ownerSession)
  assert.equal(backupResponse.status, 200)
  const backupBytes = Buffer.from(await backupResponse.arrayBuffer())
  assert.equal(backupBytes.subarray(0, 16).toString('binary'), 'SQLite format 3\u0000')

  const resetRequest = await post('/api/auth/password-reset-request', { email: 'worker@auth-workflows.test' })
  assert.equal(resetRequest.status, 200)
  const resetRequests = await fetch(`${baseUrl}/api/admin/password-reset-requests`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.equal(resetRequests.requests.length, 1)

  const issuedPasswordResponse = await post(
    `/api/admin/password-reset-requests/${resetRequests.requests[0].id}/issue`,
    {},
    adminSession,
  )
  assert.equal(issuedPasswordResponse.status, 200)
  const temporaryPassword = (await issuedPasswordResponse.json()).temporaryPassword
  assert.ok(temporaryPassword.length >= 12)

  const temporaryLogin = await post('/api/auth/login', {
    email: 'worker@auth-workflows.test',
    password: temporaryPassword,
  })
  assert.equal(temporaryLogin.status, 200)
  const temporarySession = sessionFrom(temporaryLogin)
  assert.equal((await temporaryLogin.json()).user.must_change_password, true)
  const blockedUntilPasswordChanged = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: temporarySession } })
  assert.equal(blockedUntilPasswordChanged.status, 403)
  assert.equal((await blockedUntilPasswordChanged.json()).code, 'PASSWORD_CHANGE_REQUIRED')

  const changedPassword = await post('/api/auth/change-password', {
    currentPassword: temporaryPassword,
    newPassword: 'Worker-new-password-456!',
  }, temporarySession)
  assert.equal(changedPassword.status, 200)
  const unblockedWorker = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: temporarySession } })
  assert.equal(unblockedWorker.status, 200)
  const loginWithChangedPassword = await post('/api/auth/login', {
    email: 'worker@auth-workflows.test',
    password: 'Worker-new-password-456!',
  })
  assert.equal(loginWithChangedPassword.status, 200)

  const ownerToken = ownerSession.slice('taskit.sid='.length)
  const sessionStore = openDatabase(databasePath)
  sessionStore.prepare('UPDATE sessions SET superuser_verified_at = ? WHERE token_hash = ?')
    .run(Date.now() - 16 * 60 * 1000, crypto.createHash('sha256').update(ownerToken).digest('hex'))
  sessionStore.close()
  const staleConfirmation = await apiRequest('GET', '/api/admin/db/tables', undefined, ownerSession)
  assert.equal(staleConfirmation.status, 403)
  assert.equal((await staleConfirmation.json()).code, 'SUPERUSER_REAUTH_REQUIRED')
  const refreshedConfirmation = await post('/api/auth/reauth', { password: ownerPassword }, ownerSession)
  assert.equal(refreshedConfirmation.status, 200)

  const secondBrandUpdate = await apiRequest('PUT', '/api/settings', {
    brand_color: '#123abc', logo_data_url: 'data:image/png;base64,aGVsbG8=',
    support_contact_name: 'Partner Support', support_contact_link: 'https://example.com/support',
  }, secondAdminSession)
  assert.equal(secondBrandUpdate.status, 200, await secondBrandUpdate.clone().text())
  const secondSlug = (await fetch(`${baseUrl}/api/admin/companies`, { headers: { cookie: ownerSession } }).then((response) => response.json())).companies
    .find((company) => company.id === secondCompany.company.id)?.slug
  assert.ok(secondSlug)
  const publicBrand = await fetch(`${baseUrl}/api/public/company/${encodeURIComponent(secondSlug)}`)
  assert.equal(publicBrand.status, 200)
  const publicBrandJson = await publicBrand.json()
  assert.deepEqual(Object.keys(publicBrandJson).sort(), ['brand_color', 'logo_data_url', 'name', 'slug', 'support_contact_link', 'support_contact_name'].sort())
  assert.equal(publicBrandJson.brand_color, '#123abc')
  assert.equal(publicBrandJson.support_contact_name, 'Partner Support')

  const invalidBrand = await apiRequest('PUT', '/api/settings', { brand_color: 'red' }, secondAdminSession)
  assert.equal(invalidBrand.status, 400)
  const invalidLogo = await apiRequest('PUT', '/api/settings', { logo_data_url: 'javascript:alert(1)' }, secondAdminSession)
  assert.equal(invalidLogo.status, 400)
  const invalidSupportLink = await apiRequest('PUT', '/api/settings', { support_contact_link: 'javascript:alert(1)' }, secondAdminSession)
  assert.equal(invalidSupportLink.status, 400)
  assert.equal((await fetch(`${baseUrl}/api/public/company/does-not-exist`)).status, 404)
})
