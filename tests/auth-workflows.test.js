import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import Database from 'better-sqlite3'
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
let server
let baseUrl

const legacyDatabase = new Database(databasePath)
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
`)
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
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })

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
  const ownerLogin = await post('/api/auth/login', { email: ownerEmail, password: ownerPassword })
  assert.equal(ownerLogin.status, 200)
  const ownerSession = sessionFrom(ownerLogin)
  assert.ok(ownerSession)

  const lockedData = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: ownerSession } })
  assert.equal(lockedData.status, 403)
  assert.equal((await lockedData.json()).code, 'SUPERUSER_REAUTH_REQUIRED')

  const ownerReauth = await post('/api/auth/reauth', { password: ownerPassword }, ownerSession)
  assert.equal(ownerReauth.status, 200)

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
  const noOwnerRecoveryRequest = await fetch(`${baseUrl}/api/admin/password-reset-requests`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.equal(noOwnerRecoveryRequest.requests.length, 0)

  const requests = await fetch(`${baseUrl}/api/admin/worker-requests`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.equal(requests.requests.length, 1)
  const approval = await post(`/api/admin/worker-requests/${requests.requests[0].id}/approve`, {}, adminSession)
  assert.equal(approval.status, 200)

  const workerLogin = await post('/api/auth/login', {
    email: 'worker@auth-workflows.test',
    password: 'Worker-password-123!',
  })
  assert.equal(workerLogin.status, 200)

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
})
