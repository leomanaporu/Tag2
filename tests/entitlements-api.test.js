import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'taskit-entitlements-api-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
const ownerEmail = 'entitlements-owner@test.invalid'
const ownerPassword = 'Entitlements-owner-password-123!'
let server
let baseUrl
let serverOutput = ''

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

const sessionFrom = (response) => response.headers.get('set-cookie')?.split(';', 1)[0] || ''

const apiRequest = (method, route, body, session = '') => fetch(`${baseUrl}${route}`, {
  method,
  headers: {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...(session ? { cookie: session } : {}),
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const post = (route, body, session = '') => apiRequest('POST', route, body, session)

const updateCompany = (sql, values = []) => {
  const database = new DatabaseSync(databasePath)
  try {
    database.prepare(sql).run(...values)
  } finally {
    database.close()
  }
}

before(async () => {
  const port = await getAvailablePort()
  baseUrl = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      TASKIT_DATABASE_PATH: databasePath,
      TASKIT_APP_ORIGIN: baseUrl,
      TASKIT_SUPERUSER_EMAIL: ownerEmail,
      TASKIT_SUPERUSER_PASSWORD: ownerPassword,
      TASKIT_SUPERUSER_NAME: 'Entitlements Test Owner',
      TASKIT_SUPERUSER_ENTRANCE_PASSWORD: '',
      BILLING_CURRENCY: 'PHP',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout.on('data', (chunk) => { serverOutput += chunk.toString() })
  server.stderr.on('data', (chunk) => { serverOutput += chunk.toString() })

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`TaskIT API exited early: ${serverOutput}`)
    try {
      const response = await fetch(`${baseUrl}/api/auth/status`, { signal: AbortSignal.timeout(500) })
      if (response.ok) return
    } catch {
      await delay(100)
    }
  }
  throw new Error(`TaskIT API did not start: ${serverOutput}`)
})

after(async () => {
  if (server && server.exitCode === null) {
    server.kill()
    await new Promise((resolve) => server.once('exit', resolve))
  }
  await rm(temporaryDirectory, { recursive: true, force: true })
})

test('serves calculated pricing publicly without authentication', async () => {
  const response = await fetch(`${baseUrl}/api/pricing`)
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.currency, 'PHP')
  assert.deepEqual(data.plans.map(({ period, amountMajor, amountMinor }) => ({
    period,
    amountMajor,
    amountMinor,
  })), [
    { period: '1m', amountMajor: 299, amountMinor: 29900 },
    { period: '3m', amountMajor: 852, amountMinor: 85200 },
    { period: '6m', amountMajor: 1615, amountMinor: 161500 },
    { period: '12m', amountMajor: 3050, amountMinor: 305000 },
  ])
})

test('enforces workspace plans without crossing tenant boundaries', async () => {
  const ownerLogin = await post('/api/auth/login', { email: ownerEmail, password: ownerPassword })
  if (ownerLogin.status !== 200) {
    throw new Error(`Owner login failed: ${await ownerLogin.clone().text()}\n${serverOutput}`)
  }
  const ownerSession = sessionFrom(ownerLogin)
  assert.ok(ownerSession)
  assert.equal((await post('/api/auth/reauth', { password: ownerPassword }, ownerSession)).status, 200)

  const ownerCustomerResponse = await post('/api/customers', {
    name: 'Private Owner Customer',
    email: 'private-owner@test.invalid',
  }, ownerSession)
  assert.equal(ownerCustomerResponse.status, 201, await ownerCustomerResponse.clone().text())

  const companyResponse = await post('/api/admin/companies', {
    companyName: 'Entitlements Workspace',
    adminName: 'Workspace Admin',
    adminEmail: 'admin@entitlements.test',
  }, ownerSession)
  assert.equal(companyResponse.status, 201, await companyResponse.clone().text())
  const company = await companyResponse.json()

  const workerRegistration = await post('/api/auth/register', {
    name: 'Workspace Worker',
    email: 'worker@entitlements.test',
    password: 'Entitlements-worker-password-789!',
    companySerial: company.serial,
  })
  assert.equal(workerRegistration.status, 201, await workerRegistration.clone().text())

  const adminLogin = await post('/api/auth/login', {
    email: company.admin.email,
    password: company.temporaryPassword,
  })
  assert.equal(adminLogin.status, 200, await adminLogin.clone().text())
  const adminSession = sessionFrom(adminLogin)
  assert.ok(adminSession)
  const changedPassword = await post('/api/auth/change-password', {
    currentPassword: company.temporaryPassword,
    newPassword: 'Entitlements-admin-password-456!',
  }, adminSession)
  assert.equal(changedPassword.status, 200, await changedPassword.clone().text())

  const entitlementsResponse = await fetch(`${baseUrl}/api/workspace/entitlements`, {
    headers: { cookie: adminSession },
  })
  assert.equal(entitlementsResponse.status, 200)
  const { workspace, entitlements } = await entitlementsResponse.json()
  assert.equal(workspace.plan, 'managed')
  assert.equal(entitlements.limits.maxWorkers, null)
  assert.deepEqual(new Set(entitlements.features), new Set([
    'shared_tasks', 'customers', 'inventory', 'worker_accounts',
  ]))

  const clientPlanChange = await apiRequest('PUT', '/api/settings', { plan: 'active' }, adminSession)
  assert.equal(clientPlanChange.status, 403)
  const databasePlanChange = await post('/api/admin/db/query', {
    sql: `UPDATE companies SET plan = 'active' WHERE id = ${company.company.id}`,
    confirmWrite: true,
  }, adminSession)
  assert.equal(databasePlanChange.status, 403)
  const managedPlan = new DatabaseSync(databasePath)
  assert.equal(managedPlan.prepare('SELECT plan FROM companies WHERE id = ?').get(company.company.id).plan, 'managed')
  managedPlan.close()

  const privateCustomers = await fetch(`${baseUrl}/api/customers`, { headers: { cookie: adminSession } })
    .then((response) => response.json())
  assert.deepEqual(privateCustomers.customers, [])

  updateCompany(
    'UPDATE companies SET plan = ?, trial_ends_at = ? WHERE id = ?',
    ['trial', new Date(Date.now() - 86400000).toISOString(), company.company.id],
  )

  const expiredEntitlements = await fetch(`${baseUrl}/api/workspace/entitlements`, {
    headers: { cookie: adminSession },
  })
  assert.equal(expiredEntitlements.status, 200)
  assert.equal((await expiredEntitlements.json()).workspace.plan, 'expired')

  const expiredRead = await fetch(`${baseUrl}/api/tasks`, { headers: { cookie: adminSession } })
  assert.equal(expiredRead.status, 200)
  const expiredWrite = await post('/api/tasks', {
    date: '2026-01-18',
    customer: 'Expired Workspace Task',
    location: 'Expired Workspace',
  }, adminSession)
  assert.equal(expiredWrite.status, 402)
  assert.equal((await expiredWrite.json()).code, 'WORKSPACE_EXPIRED')
  const expiredWorkerRegistration = await post('/api/auth/register', {
    name: 'Expired Workspace Worker',
    email: 'expired-worker@entitlements.test',
    password: 'Expired-worker-password-456!',
    companySerial: company.serial,
  })
  assert.equal(expiredWorkerRegistration.status, 402)
  assert.equal((await expiredWorkerRegistration.json()).code, 'WORKSPACE_EXPIRED')

  const authStillWorks = await post('/api/auth/logout', {}, adminSession)
  assert.equal(authStillWorks.status, 200)
})
