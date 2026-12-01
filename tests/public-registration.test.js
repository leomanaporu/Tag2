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
const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'taskit-public-registration-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
const ownerEmail = 'registration-owner@test.invalid'
const ownerPassword = 'Registration-owner-password-123!'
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

const apiRequest = (method, route, body, session = '') => fetch(`${baseUrl}${route}`, {
  method,
  headers: {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...(session ? { cookie: session } : {}),
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const post = (route, body, session = '') => apiRequest('POST', route, body, session)

const verificationLinks = () => Array.from(
  serverOutput.matchAll(/TaskIT verification link: (https?:\/\/\S+)/g),
  (match) => new URL(match[1]),
)

const waitForVerificationLink = async (previousCount) => {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const links = verificationLinks()
    if (links.length > previousCount) return links[links.length - 1]
    await delay(25)
  }
  throw new Error(`Verification link was not logged by the development email transport:\n${serverOutput}`)
}

const register = (companyName, email, password = 'Registration-password-123!') => post('/api/register', {
  companyName,
  name: 'Workspace Admin',
  email,
  password,
  termsAccepted: true,
})

const verify = (url) => post('/api/auth/verify-email', { token: url.searchParams.get('token') })

const readDatabase = (sql, ...values) => {
  const database = new DatabaseSync(databasePath)
  try {
    return database.prepare(sql).get(...values)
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
      TASKIT_SUPERUSER_NAME: 'Registration Test Owner',
      TASKIT_SUPERUSER_ENTRANCE_PASSWORD: '',
      CAPTCHA_PROVIDER: 'none',
      SMTP_HOST: '',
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

test('starts a self-signup trial only after email verification', async () => {
  const response = await register('Verified Trial Workspace', 'admin+trial@verified-trial.test')
  assert.equal(response.status, 202, await response.clone().text())
  assert.match((await response.json()).message, /verify your email/)

  const pending = readDatabase(
    `SELECT c.plan, c.source, c.plan_source, c.trial_ends_at,
      u.role, u.email_verified_at, u.password_hash
     FROM companies c JOIN users u ON u.company_id = c.id
     WHERE u.email = ?`,
    'admin+trial@verified-trial.test',
  )
  assert.equal(pending.plan, 'trial')
  assert.equal(pending.source, 'self_signup')
  assert.equal(pending.plan_source, 'self_serve')
  assert.equal(pending.trial_ends_at, null)
  assert.equal(pending.role, 'admin')
  assert.equal(pending.email_verified_at, null)
  assert.match(pending.password_hash, /^scrypt\$/)

  const rejectedLogin = await post('/api/auth/login', {
    email: 'admin+trial@verified-trial.test',
    password: 'Registration-password-123!',
  })
  assert.equal(rejectedLogin.status, 401)
  assert.equal((await rejectedLogin.json()).error, 'Invalid username or password.')

  const firstUrl = await waitForVerificationLink(0)
  assert.equal(firstUrl.pathname, '/verify-email')
  const duplicateResponse = await register('Ignored Duplicate Workspace', 'admin+trial@verified-trial.test')
  assert.equal(duplicateResponse.status, 202)
  const secondUrl = await waitForVerificationLink(1)
  assert.notEqual(firstUrl.searchParams.get('token'), secondUrl.searchParams.get('token'))
  assert.equal((await verify(firstUrl)).status, 400)

  const verifiedResponse = await verify(secondUrl)
  assert.equal(verifiedResponse.status, 200, await verifiedResponse.clone().text())
  const verified = readDatabase(
    `SELECT c.plan, c.trial_ends_at, u.email_verified_at
     FROM companies c JOIN users u ON u.company_id = c.id
     WHERE u.email = ?`,
    'admin+trial@verified-trial.test',
  )
  assert.ok(verified.email_verified_at)
  assert.equal(verified.plan, 'trial')
  assert.equal(Date.parse(verified.trial_ends_at) - Date.parse(verified.email_verified_at), 3 * 24 * 60 * 60 * 1000)
  assert.equal((await verify(secondUrl)).status, 200)

  const login = await post('/api/auth/login', {
    email: 'admin+trial@verified-trial.test',
    password: 'Registration-password-123!',
  })
  assert.equal(login.status, 200, await login.clone().text())
  const session = login.headers.get('set-cookie')?.split(';', 1)[0]
  assert.ok(session)
  const entitlements = await fetch(`${baseUrl}/api/workspace/entitlements`, {
    headers: { cookie: session },
  })
  assert.equal(entitlements.status, 200)
  assert.equal((await entitlements.json()).workspace.plan, 'trial')

  const companyCount = readDatabase('SELECT COUNT(*) AS count FROM companies').count
  const repeatedVerifiedEmail = await register('Ignored Verified Workspace', 'admin+trial@verified-trial.test')
  assert.equal(repeatedVerifiedEmail.status, 202)
  assert.equal(readDatabase('SELECT COUNT(*) AS count FROM companies').count, companyCount)
})

test('blocks repeat trials for verified company domains but allows personal email domains', async () => {
  let linkCount = verificationLinks().length
  const firstCompany = await register('Domain Trial One', 'owner@repeat-company.example')
  assert.equal(firstCompany.status, 202)
  const firstCompanyLink = await waitForVerificationLink(linkCount)
  linkCount += 1
  const secondPendingCompany = await register('Domain Trial Pending', 'pending@repeat-company.example')
  assert.equal(secondPendingCompany.status, 202)
  const secondCompanyLink = await waitForVerificationLink(linkCount)
  linkCount += 1
  assert.equal((await verify(firstCompanyLink)).status, 200)
  assert.equal((await verify(secondCompanyLink)).status, 400)
  const blockedPendingWorkspace = readDatabase(
    `SELECT c.trial_ends_at, u.email_verified_at
     FROM companies c JOIN users u ON u.company_id = c.id
     WHERE u.email = ?`,
    'pending@repeat-company.example',
  )
  assert.equal(blockedPendingWorkspace.trial_ends_at, null)
  assert.equal(blockedPendingWorkspace.email_verified_at, null)

  const beforeBlockedSignup = readDatabase('SELECT COUNT(*) AS count FROM companies').count
  const blockedDomain = await register('Domain Trial Two', 'another@repeat-company.example')
  assert.equal(blockedDomain.status, 202)
  assert.equal(readDatabase('SELECT COUNT(*) AS count FROM companies').count, beforeBlockedSignup)

  const firstPersonal = await register('Personal Trial One', 'first-user@gmail.com')
  assert.equal(firstPersonal.status, 202)
  const firstPersonalLink = await waitForVerificationLink(linkCount)
  linkCount += 1
  assert.equal((await verify(firstPersonalLink)).status, 200)

  const secondPersonal = await register('Personal Trial Two', 'second-user@gmail.com')
  assert.equal(secondPersonal.status, 202)
  const secondPersonalLink = await waitForVerificationLink(linkCount)
  assert.equal((await verify(secondPersonalLink)).status, 200)
})

test('rate-limits public registration attempts', async () => {
  const body = {
    companyName: 'Rate Limit',
    name: 'Workspace Admin',
    email: 'limited@registration-limit.test',
    password: 'short',
    termsAccepted: true,
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await post('/api/register', body)).status, 400)
  }
  assert.equal((await post('/api/register', body)).status, 429)
})
