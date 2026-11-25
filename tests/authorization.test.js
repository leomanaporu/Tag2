import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taskit-auth-test-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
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
const post = (route, body, session = '') => fetch(`${baseUrl}${route}`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(session ? { cookie: session } : {}),
  },
  body: JSON.stringify(body),
})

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
      TASKIT_SUPERUSER_EMAIL: '',
      TASKIT_SUPERUSER_PASSWORD: '',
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
  await fs.rm(temporaryDirectory, { recursive: true, force: true })
})

test('enforces one-time setup and the superuser > admin > worker hierarchy', async () => {
  const initialStatus = await fetch(`${baseUrl}/api/auth/status`).then((response) => response.json())
  assert.equal(initialStatus.needsSetup, true)
  assert.equal(initialStatus.user, null)

  const unauthenticatedCreate = await post('/api/users', {
    name: 'Unauthorized',
    email: 'unauthorized@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
    role: 'admin',
  })
  assert.equal(unauthenticatedCreate.status, 401)

  const ownerSetup = await post('/api/auth/setup', {
    companyName: 'Northstar Service Co.',
    name: 'Workspace Owner',
    email: 'owner@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
  })
  assert.equal(ownerSetup.status, 201)
  const ownerSession = sessionFrom(ownerSetup)
  assert.ok(ownerSession)
  const configuredStatus = await fetch(`${baseUrl}/api/auth/status`, { headers: { cookie: ownerSession } }).then((response) => response.json())
  assert.equal(configuredStatus.companyName, 'Northstar Service Co.')

  const repeatedSetup = await post('/api/auth/setup', {
    name: 'Second Owner',
    email: 'second-owner@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
  })
  assert.equal(repeatedSetup.status, 409)

  const adminPassword = crypto.randomBytes(18).toString('base64url')
  const createAdmin = await post('/api/users', {
    name: 'Company Admin',
    email: 'admin@example.test',
    password: adminPassword,
    role: 'admin',
  }, ownerSession)
  assert.equal(createAdmin.status, 201)

  const ownerCannotCreateWorker = await post('/api/users', {
    name: 'Direct Worker',
    email: 'direct-worker@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
    role: 'worker',
  }, ownerSession)
  assert.equal(ownerCannotCreateWorker.status, 403)

  const adminLogin = await post('/api/auth/login', { email: 'admin@example.test', password: adminPassword })
  assert.equal(adminLogin.status, 200)
  const adminSession = sessionFrom(adminLogin)
  assert.ok(adminSession)

  const workerPassword = crypto.randomBytes(18).toString('base64url')
  const createWorker = await post('/api/users', {
    name: 'Field Worker',
    email: 'worker@example.test',
    password: workerPassword,
    role: 'worker',
  }, adminSession)
  assert.equal(createWorker.status, 201)

  const adminCannotCreateAdmin = await post('/api/users', {
    name: 'Extra Admin',
    email: 'extra-admin@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
    role: 'admin',
  }, adminSession)
  assert.equal(adminCannotCreateAdmin.status, 403)

  const workerLogin = await post('/api/auth/login', { email: 'worker@example.test', password: workerPassword })
  assert.equal(workerLogin.status, 200)
  const workerSession = sessionFrom(workerLogin)
  assert.ok(workerSession)

  const workerCannotCreateAccount = await post('/api/users', {
    name: 'Another Worker',
    email: 'another-worker@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
    role: 'worker',
  }, workerSession)
  assert.equal(workerCannotCreateAccount.status, 403)

  const workerCannotListAccounts = await fetch(`${baseUrl}/api/users`, { headers: { cookie: workerSession } })
  assert.equal(workerCannotListAccounts.status, 403)

  const ownerAccounts = await fetch(`${baseUrl}/api/users`, { headers: { cookie: ownerSession } }).then((response) => response.json())
  assert.deepEqual(ownerAccounts.map((account) => account.role).sort(), ['admin', 'worker'])

  const adminAccounts = await fetch(`${baseUrl}/api/users`, { headers: { cookie: adminSession } }).then((response) => response.json())
  assert.deepEqual(adminAccounts.map((account) => account.role), ['worker'])

  const publicSignup = await post('/api/auth/signup', {
    name: 'Public User',
    email: 'public@example.test',
    password: crypto.randomBytes(18).toString('base64url'),
  })
  assert.equal(publicSignup.status, 404)
})