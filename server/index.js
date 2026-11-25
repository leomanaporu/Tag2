import 'dotenv/config'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import Database from 'better-sqlite3'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

const scrypt = promisify(crypto.scrypt)
const root = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(root, '..')
const databasePath = path.resolve(projectRoot, process.env.TASKIT_DATABASE_PATH || 'data/taskit.sqlite')
const port = Number(process.env.PORT || 3001)
const sessionLifetime = 12 * 60 * 60 * 1000
const cookieName = 'taskit.sid'
const defaultCompanyName = process.env.TASKIT_COMPANY_NAME?.trim() || 'Company Name'

fs.mkdirSync(path.dirname(databasePath), { recursive: true })

const db = new Database(databasePath)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('superuser', 'admin', 'worker')),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    customer TEXT NOT NULL,
    location TEXT NOT NULL,
    fee REAL NOT NULL CHECK (fee >= 0),
    status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'done')),
    payment_state TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_state IN ('unpaid', 'pending_admin', 'paid')),
    pending_delete INTEGER NOT NULL DEFAULT 0,
    delete_reason TEXT NOT NULL DEFAULT '',
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY,
    actor_user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    task_id INTEGER,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`)
db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
  .run('company_name', defaultCompanyName)

const getCompanyName = () => db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value || defaultCompanyName

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = await scrypt(password, salt, 64)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

const verifyPassword = async (password, storedHash) => {
  const [algorithm, salt, expected] = storedHash.split('$')
  if (algorithm !== 'scrypt' || !salt || !expected) return false
  const actual = await scrypt(password, salt, 64)
  const expectedBuffer = Buffer.from(expected, 'hex')
  return expectedBuffer.length === actual.length && crypto.timingSafeEqual(actual, expectedBuffer)
}

const createUser = async ({ name, email, password, role, createdBy = null }) => {
  const passwordHash = await hashPassword(password)
  return db.prepare(
    'INSERT INTO users (name, email, password_hash, role, created_by) VALUES (?, ?, ?, ?, ?)',
  ).run(name.trim(), email.trim().toLowerCase(), passwordHash, role, createdBy)
}

const bootstrapFirstOwner = async () => {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count
  if (userCount > 0) return

  const email = process.env.TASKIT_SUPERUSER_EMAIL?.trim()
  const password = process.env.TASKIT_SUPERUSER_PASSWORD
  if (!email && !password) return
  if (!email || !password || password.length < 12) {
    throw new Error('Set both TASKIT_SUPERUSER_EMAIL and TASKIT_SUPERUSER_PASSWORD (at least 12 characters).')
  }

  await createUser({
    name: process.env.TASKIT_SUPERUSER_NAME?.trim() || 'TaskIT Owner',
    email,
    password,
    role: 'superuser',
  })
  console.info(`Created initial TaskIT superuser: ${email}`)
}

const cookieToken = (request) => {
  const entry = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
  return entry ? decodeURIComponent(entry.slice(cookieName.length + 1)) : ''
}

const tokenDigest = (token) => crypto.createHash('sha256').update(token).digest('hex')
const secureCookie = process.env.NODE_ENV === 'production' ? '; Secure' : ''
const setSessionCookie = (response, token) => {
  response.setHeader(
    'Set-Cookie',
    `${cookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime / 1000}${secureCookie}`,
  )
}
const clearSessionCookie = (response) => {
  response.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie}`)
}

const userFromRow = (row) => row && ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
})

const authenticate = (request, response, next) => {
  const token = cookieToken(request)
  if (!token) return next()

  const now = Date.now()
  const session = db.prepare(`
    SELECT sessions.token_hash, sessions.expires_at, users.id, users.name, users.email, users.role
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(tokenDigest(token))

  if (!session || session.expires_at <= now) {
    if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash)
    clearSessionCookie(response)
    return next()
  }

  request.user = userFromRow(session)
  request.sessionTokenHash = session.token_hash
  const newExpiry = now + sessionLifetime
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(newExpiry, session.token_hash)
  setSessionCookie(response, token)
  return next()
}

const requireUser = (request, response, next) => {
  if (!request.user) return response.status(401).json({ error: 'Sign in to continue.' })
  return next()
}

const allowRoles = (...roles) => (request, response, next) => {
  if (!request.user || !roles.includes(request.user.role)) {
    return response.status(request.user ? 403 : 401).json({ error: 'You do not have permission to do that.' })
  }
  return next()
}

const audit = (actorUserId, action, taskId, details = {}) => {
  db.prepare('INSERT INTO audit_log (actor_user_id, action, task_id, details) VALUES (?, ?, ?, ?)')
    .run(actorUserId, action, taskId, JSON.stringify(details))
}

const taskFromRow = (row) => ({
  id: row.id,
  date: row.date,
  customer: row.customer,
  location: row.location,
  fee: row.fee,
  status: row.status,
  paymentState: row.payment_state,
  pendingDelete: Boolean(row.pending_delete),
  deleteReason: row.delete_reason,
})

const taskById = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
const validateTask = (body) => {
  const dateIsValid = typeof body.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
    && !Number.isNaN(Date.parse(`${body.date}T12:00:00Z`))
  const fee = Number(body.fee)
  return dateIsValid
    && typeof body.customer === 'string' && body.customer.trim().length > 0 && body.customer.length <= 160
    && typeof body.location === 'string' && body.location.trim().length > 0 && body.location.length <= 240
    && Number.isFinite(fee) && fee >= 0 && fee <= 100000000
}

const app = express()
app.disable('x-powered-by')
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1)
app.use(helmet())
app.use(express.json({ limit: '16kb' }))
app.use(authenticate)

const allowedOrigins = new Set(
  (process.env.TASKIT_ALLOWED_ORIGINS || process.env.TASKIT_APP_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean),
)
app.use('/api', (request, response, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const origin = request.get('origin')
    if (origin && !allowedOrigins.has(origin)) {
      return response.status(403).json({ error: 'Request origin is not allowed.' })
    }
  }
  return next()
})

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Try again later.' },
})

app.get('/api/auth/status', (request, response) => {
  const hasOwner = db.prepare("SELECT 1 FROM users WHERE role = 'superuser' LIMIT 1").get()
  response.json({ user: request.user || null, companyName: getCompanyName(), needsSetup: !hasOwner })
})

app.post('/api/auth/setup', async (request, response) => {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    return response.status(409).json({ error: 'Initial setup has already been completed.' })
  }

  const { name, email, password, companyName } = request.body
  const workspaceName = typeof companyName === 'string' ? companyName.trim() : ''
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120
    || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    || workspaceName.length < 2 || workspaceName.length > 160
    || typeof password !== 'string' || password.length < 12 || password.length > 200) {
    return response.status(400).json({ error: 'Enter a company name, your name, a valid email, and a password of at least 12 characters.' })
  }

  const passwordHash = await hashPassword(password)
  const insertOwner = db.transaction(() => {
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return null
    const result = db.prepare(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, \'superuser\')',
    ).run(name.trim(), email.trim().toLowerCase(), passwordHash)
    db.prepare("INSERT INTO settings (key, value) VALUES ('company_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(workspaceName)
    return result
  })
  const created = insertOwner.immediate()
  if (!created) return response.status(409).json({ error: 'Initial setup has already been completed.' })

  const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(created.lastInsertRowid)
  const token = crypto.randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenDigest(token), owner.id, Date.now() + sessionLifetime)
  setSessionCookie(response, token)
  return response.status(201).json({ user: userFromRow(owner), companyName: getCompanyName() })
})

app.post('/api/auth/login', loginLimiter, async (request, response) => {
  const email = typeof request.body.email === 'string' ? request.body.email.trim() : ''
  const password = typeof request.body.password === 'string' ? request.body.password : ''
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email)
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return response.status(401).json({ error: 'Email or password is incorrect.' })
  }

  const token = crypto.randomBytes(32).toString('base64url')
  const expiresAt = Date.now() + sessionLifetime
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenDigest(token), row.id, expiresAt)
  setSessionCookie(response, token)
  return response.json({ user: userFromRow(row) })
})

app.post('/api/auth/logout', (request, response) => {
  if (request.sessionTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(request.sessionTokenHash)
  }
  clearSessionCookie(response)
  return response.status(204).end()
})

app.get('/api/users', requireUser, (request, response) => {
  if (!['superuser', 'admin'].includes(request.user.role)) {
    return response.status(403).json({ error: 'Workers cannot manage accounts.' })
  }

  const rows = request.user.role === 'superuser'
    ? db.prepare("SELECT id, name, email, role, created_at FROM users WHERE role != 'superuser' ORDER BY created_at DESC").all()
    : db.prepare("SELECT id, name, email, role, created_at FROM users WHERE role = 'worker' AND created_by = ? ORDER BY created_at DESC").all(request.user.id)
  return response.json(rows.map(({ created_at, ...row }) => ({ ...row, createdAt: created_at })))
})

app.post('/api/users', requireUser, async (request, response) => {
  const allowedRole = request.user.role === 'superuser'
    ? 'admin'
    : request.user.role === 'admin'
      ? 'worker'
      : null

  if (!allowedRole || request.body.role !== allowedRole) {
    return response.status(403).json({ error: 'This account cannot create that role.' })
  }

  const { name, email, password } = request.body
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120
    || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    || typeof password !== 'string' || password.length < 12 || password.length > 200) {
    return response.status(400).json({ error: 'Enter a name, valid email, and password of at least 12 characters.' })
  }

  try {
    const result = await createUser({ name, email, password, role: allowedRole, createdBy: request.user.id })
    return response.status(201).json({
      id: result.lastInsertRowid,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      role: allowedRole,
    })
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return response.status(409).json({ error: 'An account with that email already exists.' })
    }
    throw error
  }
})

app.get('/api/tasks', requireUser, (_request, response) => {
  const rows = db.prepare('SELECT * FROM tasks ORDER BY date, id DESC').all()
  return response.json(rows.map(taskFromRow))
})

app.post('/api/tasks', requireUser, allowRoles('superuser', 'admin'), (request, response) => {
  if (!validateTask(request.body)) {
    return response.status(400).json({ error: 'Enter a valid date, customer, location, and non-negative fee.' })
  }

  const result = db.prepare(`
    INSERT INTO tasks (date, customer, location, fee, created_by)
    VALUES (?, ?, ?, ?, ?)
  `).run(request.body.date, request.body.customer.trim(), request.body.location.trim(), Number(request.body.fee), request.user.id)
  audit(request.user.id, 'task.created', result.lastInsertRowid, {})
  return response.status(201).json(taskFromRow(taskById(result.lastInsertRowid)))
})

app.post('/api/tasks/:id/finish', requireUser, (request, response) => {
  const task = taskById(Number(request.params.id))
  if (!task) return response.status(404).json({ error: 'Task not found.' })
  db.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(task.id)
  audit(request.user.id, 'task.finished', task.id, {})
  return response.json(taskFromRow(taskById(task.id)))
})

app.post('/api/tasks/:id/delete-request', requireUser, allowRoles('worker'), (request, response) => {
  const reason = typeof request.body.reason === 'string' ? request.body.reason.trim() : ''
  const task = taskById(Number(request.params.id))
  if (!task) return response.status(404).json({ error: 'Task not found.' })
  if (!reason || reason.length > 1000) {
    return response.status(400).json({ error: 'A deletion reason is required.' })
  }

  db.prepare('UPDATE tasks SET pending_delete = 1, delete_reason = ? WHERE id = ?').run(reason, task.id)
  audit(request.user.id, 'task.deletion_requested', task.id, { reason })
  return response.json(taskFromRow(taskById(task.id)))
})

app.post('/api/tasks/:id/delete-review', requireUser, allowRoles('superuser', 'admin'), (request, response) => {
  const task = taskById(Number(request.params.id))
  if (!task) return response.status(404).json({ error: 'Task not found.' })
  if (!task.pending_delete) return response.status(409).json({ error: 'There is no pending deletion request.' })

  const approved = request.body.decision === 'approve'
  if (!approved && request.body.decision !== 'reject') {
    return response.status(400).json({ error: 'Choose approve or reject.' })
  }

  audit(request.user.id, approved ? 'task.deletion_approved' : 'task.deletion_rejected', task.id, {
    reason: task.delete_reason,
    task: { date: task.date, customer: task.customer, location: task.location, fee: task.fee },
  })
  if (approved) {
    db.prepare('DELETE FROM tasks WHERE id = ?').run(task.id)
    return response.status(204).end()
  }

  db.prepare("UPDATE tasks SET pending_delete = 0, delete_reason = '' WHERE id = ?").run(task.id)
  return response.json(taskFromRow(taskById(task.id)))
})

app.post('/api/tasks/:id/payment', requireUser, allowRoles('worker'), (request, response) => {
  const task = taskById(Number(request.params.id))
  if (!task) return response.status(404).json({ error: 'Task not found.' })
  if (task.status !== 'done' || task.payment_state === 'paid') {
    return response.status(409).json({ error: 'Only completed, unpaid work can be marked as collected.' })
  }
  db.prepare("UPDATE tasks SET payment_state = 'pending_admin' WHERE id = ?").run(task.id)
  audit(request.user.id, 'payment.marked_collected', task.id, {})
  return response.json(taskFromRow(taskById(task.id)))
})

app.post('/api/tasks/:id/payment/verify', requireUser, allowRoles('superuser', 'admin'), (request, response) => {
  const task = taskById(Number(request.params.id))
  if (!task) return response.status(404).json({ error: 'Task not found.' })
  if (task.payment_state !== 'pending_admin' || request.body.confirmation !== 'PAID') {
    return response.status(400).json({ error: 'An exact PAID confirmation is required for a pending collection.' })
  }
  db.prepare("UPDATE tasks SET payment_state = 'paid' WHERE id = ?").run(task.id)
  audit(request.user.id, 'payment.verified', task.id, {})
  return response.json(taskFromRow(taskById(task.id)))
})

app.use('/api', (_request, response) => response.status(404).json({ error: 'API route not found.' }))

const distPath = path.join(projectRoot, 'dist')
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath))
  app.get(/.*/, (_request, response) => response.sendFile(path.join(distPath, 'index.html')))
}

await bootstrapFirstOwner()

app.listen(port, () => {
  console.info(`TaskIT server listening on http://localhost:${port}`)
  if (!db.prepare("SELECT 1 FROM users WHERE role = 'superuser' LIMIT 1").get()) {
    console.warn('No superuser is configured. Set TASKIT_SUPERUSER_EMAIL and TASKIT_SUPERUSER_PASSWORD, then restart.')
  }
})