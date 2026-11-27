import 'dotenv/config'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { db, initDb, getSettingsMap, projectRoot, databasePath } from './db.js'
import { generateBase32Secret, verifyTOTP } from './totp.js'
import { logAudit, createNotification, sendCustomerNotification } from './notifications.js'
import { escapeHtml, sanitizeString, sanitizeEmail, sanitizeNumber, sanitizeDataUrl } from './sanitize.js'

const scrypt = promisify(crypto.scrypt)
const port = Number(process.env.PORT || 3001)
const isProduction = process.env.NODE_ENV === 'production'
const sessionLifetime = 12 * 60 * 60 * 1000
const cookieName = 'taskit.sid'

initDb()

const TASK_STATUSES = [
  'Draft',
  'Unassigned',
  'Scheduled',
  'En Route',
  'In Progress',
  'On Hold',
  'Pending Review',
  'Completed',
]
const TASK_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']
const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Overdue']

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = await scrypt(password, salt, 64)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

const verifyPassword = async (password, storedHash) => {
  const [algorithm, salt, expected] = String(storedHash || '').split('$')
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

const createTemporaryPassword = async (userId) => {
  const temporaryPassword = crypto.randomBytes(18).toString('base64url')
  const passwordHash = await hashPassword(temporaryPassword)
  db.prepare(
    'UPDATE users SET password_hash = ?, must_change_password = 1, reset_token_hash = NULL, reset_token_expires = NULL WHERE id = ?',
  ).run(passwordHash, userId)
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
  db.prepare("UPDATE password_reset_requests SET status = 'completed', resolved_at = datetime('now') WHERE user_id = ? AND status = 'pending'")
    .run(userId)
  return temporaryPassword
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
  if (!isProduction) {
    console.info(`Created initial TaskIT superuser: ${email}`)
  }
}

const cookieToken = (request) => {
  const entry = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
  return entry ? decodeURIComponent(entry.slice(cookieName.length + 1)) : null
}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

const setSessionCookie = (response, token) => {
  response.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: sessionLifetime,
    path: '/',
  })
}

const createSession = (userId, request) => {
  const token = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(token)
  const deviceInfo = sanitizeString(request.headers['user-agent'] || 'Unknown device', 200)
  const ipAddress = sanitizeString(request.ip || '', 64)
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, device_info, ip_address, created_at, expires_at) VALUES (?, ?, ?, ?, datetime('now'), ?)",
  ).run(tokenHash, userId, deviceInfo, ipAddress, Date.now() + sessionLifetime)
  return token
}

const sanitizeUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  active: Boolean(u.active),
  approval_status: u.approval_status || 'approved',
  must_change_password: Boolean(u.must_change_password),
  skills: (() => { try { return JSON.parse(u.skills || '[]') } catch { return [] } })(),
  hourly_rate: Number(u.hourly_rate || 0),
  totp_enabled: Boolean(u.totp_enabled),
  can_view_billing: Boolean(u.can_view_billing),
  can_delete_records: Boolean(u.can_delete_records),
  created_at: u.created_at,
})

const requireAuth = (request, response, next) => {
  const token = cookieToken(request)
  if (!token) return response.status(401).json({ error: 'Authentication required.' })
  const tokenHash = hashToken(token)
  const row = db.prepare(
    `SELECT s.token_hash, s.expires_at, s.superuser_verified_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
  ).get(tokenHash)

  if (!row || row.expires_at < Date.now() || !row.active) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
    response.clearCookie(cookieName, { path: '/' })
    return response.status(401).json({ error: 'Session expired or account deactivated.' })
  }

  const isAuthException = (
    (request.method === 'GET' && request.path === '/api/auth/me')
    || (request.method === 'POST' && ['/api/auth/logout', '/api/auth/reauth', '/api/auth/change-password'].includes(request.path))
  )
  if (row.must_change_password && !isAuthException) {
    return response.status(403).json({
      error: 'Change your temporary password before continuing.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    })
  }
  if (row.role === 'superuser' && !row.superuser_verified_at && !isAuthException) {
    return response.status(403).json({
      error: 'Confirm your password before entering superuser controls.',
      code: 'SUPERUSER_REAUTH_REQUIRED',
    })
  }

  request.user = sanitizeUser(row)
  request.sessionHash = tokenHash
  request.superuserVerified = Boolean(row.superuser_verified_at)
  next()
}

const requireRole = (...roles) => (request, response, next) => {
  if (!request.user || !roles.includes(request.user.role)) {
    return response.status(403).json({ error: 'Insufficient permissions.' })
  }
  next()
}

const app = express()
app.set('trust proxy', 1)
app.disable('x-powered-by')

// 1. Strict Security Headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  frameguard: { action: 'deny' },
  noSniff: true,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}))

app.use(express.json({ limit: '10mb' }))

// 9. Block sensitive files, dotfiles, internal logs, and backups from public serving
app.use((req, res, next) => {
  const lowerPath = req.path.toLowerCase()
  if (
    lowerPath.includes('/.') ||
    lowerPath.endsWith('.sqlite') ||
    lowerPath.endsWith('.sqlite-wal') ||
    lowerPath.endsWith('.sqlite-shm') ||
    lowerPath.endsWith('.env') ||
    lowerPath.endsWith('.log') ||
    lowerPath.endsWith('.map') ||
    lowerPath.includes('package.json')
  ) {
    return res.status(403).json({ error: 'Access denied.' })
  }
  next()
})

// 7. Rate Limiting Middleware
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase().trim()}`,
  message: { error: 'Too many login attempts. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
})

const generalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  message: { error: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
})

const publicPortalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Too many requests to public portal.' },
  standardHeaders: true,
  legacyHeaders: false,
})

app.use('/api/', generalApiLimiter)

// --- AUTH & SECURITY (#31 - #37) ---
app.post('/api/auth/register', loginLimiter, async (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const email = sanitizeEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const companySerial = sanitizeString(req.body?.companySerial, 100)

  if (!name || name.length < 2 || !email || password.length < 12 || password.length > 200 || !companySerial) {
    return res.status(400).json({ error: 'Name, valid email, 12-200 character password, and company serial are required.' })
  }

  const registration = db.prepare('SELECT serial_hash FROM company_registration WHERE id = 1').get()
  if (!registration) {
    return res.status(403).json({ error: 'Company registration is not available. Contact your company administrator.' })
  }
  const submittedSerialHash = crypto.createHash('sha256').update(companySerial).digest()
  const storedSerialHash = Buffer.from(registration.serial_hash, 'hex')
  if (storedSerialHash.length !== submittedSerialHash.length || !crypto.timingSafeEqual(storedSerialHash, submittedSerialHash)) {
    return res.status(400).json({ error: 'Company serial is not valid.' })
  }

  const existing = db.prepare('SELECT id, approval_status FROM users WHERE email = ?').get(email)
  if (existing && existing.approval_status !== 'rejected') {
    return res.status(409).json({ error: 'An account with this email already exists.' })
  }

  const passwordHash = await hashPassword(password)
  if (existing) {
    db.prepare(
      `UPDATE users SET name = ?, password_hash = ?, active = 0, approval_status = 'pending',
       must_change_password = 0, reset_token_hash = NULL, reset_token_expires = NULL WHERE id = ?`,
    ).run(name, passwordHash, existing.id)
  } else {
    try {
      const createPendingUser = db.transaction(() => db.prepare(
        `INSERT INTO users (name, email, password_hash, role, active, approval_status)
         VALUES (?, ?, ?, 'worker', 0, 'pending')`,
      ).run(name, email, passwordHash))
      createPendingUser()
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'An account with this email already exists.' })
      }
      throw error
    }
  }
  res.status(201).json({ message: 'Registration submitted. A company admin must approve your account before you can sign in.' })
})

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const email = sanitizeEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const totpCode = sanitizeString(req.body?.totpCode, 10)

  if (!email || !password || password.length > 200) return res.status(400).json({ error: 'Valid email and password are required.' })

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email)
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid email or password.' })
  }
  if (user.approval_status === 'pending') {
    return res.status(403).json({ error: 'Your account is waiting for approval from a company admin.' })
  }
  if (user.approval_status === 'rejected') {
    return res.status(403).json({ error: 'Your registration was not approved. Contact your company admin.' })
  }
  if (!user.active) {
    return res.status(403).json({ error: 'Account has been deactivated.' })
  }
  if (user.totp_enabled) {
    if (!totpCode) {
      return res.status(200).json({ requires2FA: true })
    }
    if (!verifyTOTP(user.totp_secret, totpCode)) {
      return res.status(401).json({ error: 'Invalid 2FA code.' })
    }
  }

  const token = createSession(user.id, req)
  setSessionCookie(res, token)
  logAudit({ actorUserId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ipAddress: req.ip })
  res.json({ user: sanitizeUser(user), settings: getSettingsMap() })
})

app.post('/api/auth/reauth', loginLimiter, requireAuth, async (req, res) => {
  if (req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Only superusers can use this confirmation step.' })
  }
  const password = String(req.body?.password || '')
  const entrancePassword = process.env.TASKIT_SUPERUSER_ENTRANCE_PASSWORD
  if (entrancePassword) {
    const expected = Buffer.from(entrancePassword)
    const actual = Buffer.from(password)
    if (!password || password.length > 200 || expected.length !== actual.length || !crypto.timingSafeEqual(actual, expected)) {
      return res.status(401).json({ error: 'Invalid superuser entrance password.' })
    }
  } else {
    const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
    if (!password || password.length > 200 || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid password.' })
    }
  }
  db.prepare('UPDATE sessions SET superuser_verified_at = ? WHERE token_hash = ?')
    .run(Date.now(), req.sessionHash)
  logAudit({ actorUserId: req.user.id, action: 'auth.superuser_reauthenticated', targetType: 'user', targetId: req.user.id, ipAddress: req.ip })
  res.json({ ok: true })
})

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '')
  const newPassword = String(req.body?.newPassword || '')
  if (newPassword.length < 12 || newPassword.length > 200) {
    return res.status(400).json({ error: 'New password must be 12-200 characters.' })
  }
  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
  if (!currentPassword || !(await verifyPassword(currentPassword, user.password_hash))) {
    return res.status(401).json({ error: 'Current password is incorrect.' })
  }
  const passwordHash = await hashPassword(newPassword)
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(passwordHash, req.user.id)
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.sessionHash)
  logAudit({ actorUserId: req.user.id, action: 'auth.password_changed', targetType: 'user', targetId: req.user.id, ipAddress: req.ip })
  res.json({ ok: true })
})

app.post('/api/auth/password-reset-request', loginLimiter, (req, res) => {
  const email = sanitizeEmail(req.body?.email)
  if (email) {
    const user = db.prepare('SELECT id, role, active, approval_status FROM users WHERE email = ?').get(email)
    if (user && user.active && user.approval_status === 'approved' && user.role !== 'superuser') {
      db.prepare("INSERT OR IGNORE INTO password_reset_requests (user_id) VALUES (?)").run(user.id)
    }
  }
  res.json({ message: 'If that account can be recovered, a company admin will review the request.' })
})

app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash)
  res.clearCookie(cookieName, { path: '/' })
  res.json({ ok: true })
})

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({
    user: req.user,
    settings: getSettingsMap(),
    superuserReauthRequired: req.user.role === 'superuser' && !req.superuserVerified,
  })
})

app.post('/api/auth/reset-password', loginLimiter, async (req, res) => {
  const email = sanitizeEmail(req.body?.email)
  const token = sanitizeString(req.body?.token, 64)
  const newPassword = String(req.body?.newPassword || '')

  if (!email || !token || newPassword.length < 12 || newPassword.length > 200) {
    return res.status(400).json({ error: 'Valid email, reset token, and 12-200 character password required.' })
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email)
  if (!user || !user.reset_token_hash || user.reset_token_expires < Date.now()) {
    return res.status(400).json({ error: 'Invalid or expired reset token.' })
  }
  if (hashToken(token) !== user.reset_token_hash) {
    return res.status(400).json({ error: 'Invalid reset token.' })
  }
  const passwordHash = await hashPassword(newPassword)
  db.prepare('UPDATE users SET password_hash = ?, reset_token_hash = NULL, reset_token_expires = NULL, must_change_password = 0 WHERE id = ?')
    .run(passwordHash, user.id)
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
  logAudit({ actorUserId: user.id, action: 'auth.password_reset', targetType: 'user', targetId: user.id, ipAddress: req.ip })
  res.json({ ok: true })
})

app.get('/api/auth/sessions', requireAuth, (req, res) => {
  const rows = db.prepare(
    'SELECT token_hash, device_info, ip_address, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC',
  ).all(req.user.id)
  res.json({
    sessions: rows.map((r) => ({
      id: r.token_hash.slice(0, 12),
      isCurrent: r.token_hash === req.sessionHash,
      device_info: r.device_info,
      ip_address: r.ip_address,
      created_at: r.created_at,
      expires_at: r.expires_at,
    })),
  })
})

app.delete('/api/auth/sessions/:prefix', requireAuth, (req, res) => {
  const prefix = sanitizeString(req.params.prefix, 16)
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash LIKE ?')
    .run(req.user.id, `${prefix}%`)
  res.json({ ok: true })
})

app.post('/api/auth/2fa/setup', requireAuth, (req, res) => {
  const secret = generateBase32Secret()
  db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, req.user.id)
  const issuer = encodeURIComponent(getSettingsMap().company_name || 'TaskIT')
  const account = encodeURIComponent(req.user.email)
  res.json({
    secret,
    otpauthUrl: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}`,
  })
})

app.post('/api/auth/2fa/enable', requireAuth, (req, res) => {
  const code = sanitizeString(req.body?.code, 10)
  const user = db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(req.user.id)
  if (!user?.totp_secret || !verifyTOTP(user.totp_secret, code)) {
    return res.status(400).json({ error: 'Invalid verification code.' })
  }
  db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(req.user.id)
  logAudit({ actorUserId: req.user.id, action: 'auth.2fa_enabled', targetType: 'user', targetId: req.user.id })
  res.json({ ok: true })
})

app.post('/api/auth/2fa/disable', requireAuth, (req, res) => {
  db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?').run(req.user.id)
  logAudit({ actorUserId: req.user.id, action: 'auth.2fa_disabled', targetType: 'user', targetId: req.user.id })
  res.json({ ok: true })
})

// --- USERS & DISPATCH (#20, #23, #24, #31, #32, #36) ---
app.get('/api/users', requireAuth, (req, res) => {
  if (req.user.role === 'worker') {
    const rows = db.prepare("SELECT id, name, email, role, skills FROM users WHERE active = 1 ORDER BY name ASC").all()
    return res.json({ users: rows.map(sanitizeUser) })
  }
  const rows = db.prepare('SELECT * FROM users ORDER BY name ASC').all()
  res.json({ users: rows.map(sanitizeUser) })
})

app.post('/api/users', requireAuth, requireRole('superuser', 'admin'), async (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const email = sanitizeEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const role = ['admin', 'worker', 'superuser'].includes(req.body?.role) ? req.body.role : 'worker'
  const skills = Array.isArray(req.body?.skills) ? req.body.skills.map((s) => sanitizeString(s, 50)).filter(Boolean) : []
  const hourlyRate = sanitizeNumber(req.body?.hourly_rate, 0, 0, 10000)

  if (!name || !email || !password || password.length < 12) {
    return res.status(400).json({ error: 'Valid name, email, and 12+ character password are required.' })
  }
  if (req.user.role === 'superuser' && role !== 'admin') {
    return res.status(403).json({ error: 'Superusers can create admin accounts only.' })
  }
  if (req.user.role === 'admin' && role !== 'worker') {
    return res.status(403).json({ error: 'Company admins can create worker accounts only.' })
  }
  try {
    const info = await createUser({ name, email, password, role, createdBy: req.user.id })
    db.prepare('UPDATE users SET skills = ?, hourly_rate = ? WHERE id = ?')
      .run(JSON.stringify(skills), hourlyRate, info.lastInsertRowid)
    logAudit({
      actorUserId: req.user.id,
      action: 'user.created',
      targetType: 'user',
      targetId: info.lastInsertRowid,
      details: { email, role },
    })
    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)
    res.status(201).json({ user: sanitizeUser(created) })
  } catch (err) {
    res.status(400).json({ error: 'User could not be created. Email may already be in use.' })
  }
})

app.post('/api/company/serial', requireAuth, requireRole('superuser'), (req, res) => {
  const serial = crypto.randomBytes(24).toString('base64url')
  const serialHash = crypto.createHash('sha256').update(serial).digest('hex')
  db.prepare(
    `INSERT INTO company_registration (id, serial_hash, updated_by)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET serial_hash = excluded.serial_hash, updated_by = excluded.updated_by, updated_at = datetime('now')`,
  ).run(serialHash, req.user.id)
  logAudit({ actorUserId: req.user.id, action: 'company.registration_serial_rotated', targetType: 'settings' })
  res.status(201).json({ serial })
})

app.get('/api/admin/worker-requests', requireAuth, requireRole('admin'), (_req, res) => {
  const rows = db.prepare(
    "SELECT * FROM users WHERE role = 'worker' AND approval_status = 'pending' ORDER BY created_at ASC",
  ).all()
  res.json({ requests: rows.map(sanitizeUser) })
})

app.post('/api/admin/worker-requests/:id/approve', requireAuth, requireRole('admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const result = db.prepare(
    "UPDATE users SET active = 1, approval_status = 'approved' WHERE id = ? AND role = 'worker' AND approval_status = 'pending'",
  ).run(targetId)
  if (!result.changes) return res.status(404).json({ error: 'Pending worker request not found.' })
  logAudit({ actorUserId: req.user.id, action: 'user.registration_approved', targetType: 'user', targetId })
  res.json({ ok: true })
})

app.post('/api/admin/worker-requests/:id/reject', requireAuth, requireRole('admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const result = db.prepare(
    "UPDATE users SET active = 0, approval_status = 'rejected' WHERE id = ? AND role = 'worker' AND approval_status = 'pending'",
  ).run(targetId)
  if (!result.changes) return res.status(404).json({ error: 'Pending worker request not found.' })
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId)
  logAudit({ actorUserId: req.user.id, action: 'user.registration_rejected', targetType: 'user', targetId })
  res.json({ ok: true })
})

app.get('/api/admin/password-reset-requests', requireAuth, requireRole('admin'), (_req, res) => {
  const requests = db.prepare(
    `SELECT r.id, r.user_id, r.created_at, u.name, u.email, u.role
     FROM password_reset_requests r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'pending' ORDER BY r.created_at ASC`,
  ).all()
  res.json({ requests })
})

app.post('/api/users/:id/reset-password', requireAuth, requireRole('superuser', 'admin'), async (req, res) => {
  const targetId = Number(req.params.id)
  const target = db.prepare('SELECT role, active, approval_status FROM users WHERE id = ?').get(targetId)
  if (!target || target.role === 'superuser' || !target.active || target.approval_status !== 'approved') {
    return res.status(404).json({ error: 'Recoverable account not found.' })
  }
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Ask another company admin to reset your password.' })
  }
  const temporaryPassword = await createTemporaryPassword(targetId)
  logAudit({ actorUserId: req.user.id, action: 'user.temporary_password_issued', targetType: 'user', targetId })
  res.json({ temporaryPassword })
})

app.post('/api/admin/password-reset-requests/:id/issue', requireAuth, requireRole('admin'), async (req, res) => {
  const requestId = Number(req.params.id)
  const resetRequest = db.prepare(
    `SELECT r.user_id, u.role, u.active, u.approval_status
     FROM password_reset_requests r JOIN users u ON u.id = r.user_id
     WHERE r.id = ? AND r.status = 'pending'`,
  ).get(requestId)
  if (!resetRequest || resetRequest.role === 'superuser' || !resetRequest.active || resetRequest.approval_status !== 'approved') {
    return res.status(404).json({ error: 'Pending password recovery request not found.' })
  }
  if (resetRequest.user_id === req.user.id) {
    return res.status(400).json({ error: 'Ask another company admin to reset your password.' })
  }
  const temporaryPassword = await createTemporaryPassword(resetRequest.user_id)
  logAudit({
    actorUserId: req.user.id,
    action: 'user.password_recovery_completed',
    targetType: 'user',
    targetId: resetRequest.user_id,
  })
  res.json({ temporaryPassword })
})

app.patch('/api/users/:id', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  if (target.role === 'superuser' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Cannot modify a superuser.' })
  }

  const { role, active, skills, hourly_rate, can_view_billing, can_delete_records } = req.body || {}
  const validRole = role && ['admin', 'worker', 'superuser'].includes(role) ? role : null
  if (target.approval_status === 'pending' && active !== undefined) {
    return res.status(403).json({ error: 'Only a company admin can approve a pending worker request.' })
  }
  if (validRole === 'superuser' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Only superusers can grant superuser role.' })
  }

  db.prepare(
    `UPDATE users SET
      role = COALESCE(?, role),
      active = COALESCE(?, active),
      skills = COALESCE(?, skills),
      hourly_rate = COALESCE(?, hourly_rate),
      can_view_billing = COALESCE(?, can_view_billing),
      can_delete_records = COALESCE(?, can_delete_records)
     WHERE id = ?`,
  ).run(
    validRole,
    active === undefined ? null : (active ? 1 : 0),
    skills === undefined ? null : JSON.stringify(Array.isArray(skills) ? skills.map((s) => sanitizeString(s, 50)) : []),
    hourly_rate === undefined ? null : sanitizeNumber(hourly_rate, 0, 0, 10000),
    can_view_billing === undefined ? null : (can_view_billing ? 1 : 0),
    can_delete_records === undefined ? null : (can_delete_records ? 1 : 0),
    targetId,
  )

  if (active === false) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId)
  }
  logAudit({
    actorUserId: req.user.id,
    action: 'user.updated',
    targetType: 'user',
    targetId,
    details: { targetId, active, role: validRole },
  })
  res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(targetId)) })
})

app.post('/api/users/:id/reset-token', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const target = db.prepare('SELECT role FROM users WHERE id = ?').get(targetId)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  if (target.role === 'superuser' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Cannot reset token for a superuser.' })
  }
  const token = crypto.randomBytes(16).toString('hex')
  db.prepare('UPDATE users SET reset_token_hash = ?, reset_token_expires = ? WHERE id = ?')
    .run(hashToken(token), Date.now() + 24 * 60 * 60 * 1000, targetId)
  logAudit({ actorUserId: req.user.id, action: 'user.reset_token_generated', targetType: 'user', targetId })
  res.json({ resetToken: token })
})

app.get('/api/users/:id/availability', requireAuth, (req, res) => {
  const targetId = Number(req.params.id)
  if (req.user.role === 'worker' && req.user.id !== targetId) {
    return res.status(403).json({ error: 'Access denied.' })
  }
  const rows = db.prepare('SELECT * FROM worker_availability WHERE user_id = ?').all(targetId)
  res.json({ availability: rows })
})

app.put('/api/users/:id/availability', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const userId = Number(req.params.id)
  const { entries = [] } = req.body || {}
  db.prepare('DELETE FROM worker_availability WHERE user_id = ?').run(userId)
  const insert = db.prepare(
    'INSERT INTO worker_availability (user_id, day_of_week, start_time, end_time, is_off, pto_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  for (const e of entries) {
    insert.run(
      userId,
      e.day_of_week ?? null,
      sanitizeString(e.start_time, 10) || '08:00',
      sanitizeString(e.end_time, 10) || '17:00',
      e.is_off ? 1 : 0,
      sanitizeString(e.pto_date, 12) || '',
      sanitizeString(e.notes, 200) || '',
    )
  }
  res.json({ ok: true })
})

app.get('/api/dispatch/workload', requireAuth, (req, res) => {
  const workers = db.prepare("SELECT id, name, skills FROM users WHERE active = 1 AND role IN ('worker', 'admin')").all()
  const tasks = db.prepare("SELECT id, assigned_to, date, scheduled_start, scheduled_end, estimated_minutes, status FROM tasks WHERE status != 'Completed'").all()
  const workload = workers.map((w) => {
    const mine = tasks.filter((t) => t.assigned_to === w.id)
    return {
      user_id: w.id,
      name: w.name,
      skills: (() => { try { return JSON.parse(w.skills || '[]') } catch { return [] } })(),
      active_tasks: mine.length,
      scheduled_minutes: mine.reduce((acc, t) => acc + Number(t.estimated_minutes || 60), 0),
    }
  })
  res.json({ workload })
})

// --- TASKS (#1-#10, #15, #17, #18, #19, #21, #22, #26, #28, #29, #30, #41) ---
const enrichTask = (task, currentUser) => {
  if (!task) return null
  const checklists = db.prepare('SELECT * FROM task_checklists WHERE task_id = ? ORDER BY sort_order ASC, id ASC').all(task.id)
  const timeLogs = db.prepare(
    `SELECT tl.*, u.name AS user_name FROM task_time_logs tl LEFT JOIN users u ON u.id = tl.user_id WHERE tl.task_id = ? ORDER BY tl.id DESC`,
  ).all(task.id)
  const photos = db.prepare('SELECT * FROM task_photos WHERE task_id = ? ORDER BY id DESC').all(task.id)
  const parts = db.prepare('SELECT * FROM task_parts WHERE task_id = ? ORDER BY id DESC').all(task.id)
  const assignee = task.assigned_to ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(task.assigned_to) : null

  const isRestrictedWorker = currentUser?.role === 'worker' && !currentUser?.can_view_billing

  return {
    ...task,
    fee: isRestrictedWorker ? 0 : task.fee,
    tax_rate: isRestrictedWorker ? 0 : task.tax_rate,
    paid_amount: isRestrictedWorker ? 0 : task.paid_amount,
    required_skills: (() => { try { return JSON.parse(task.required_skills || '[]') } catch { return [] } })(),
    checklists,
    time_logs: timeLogs,
    photos,
    parts,
    assignee,
  }
}

// Row-Level Security: Workers only retrieve their own assigned tasks or unassigned pool
app.get('/api/tasks', requireAuth, (req, res) => {
  let rows
  if (req.user.role === 'worker') {
    rows = db.prepare(
      "SELECT * FROM tasks WHERE (assigned_to = ? OR assigned_to IS NULL) ORDER BY date DESC, id DESC",
    ).all(req.user.id)
  } else {
    rows = db.prepare('SELECT * FROM tasks ORDER BY date DESC, id DESC').all()
  }

  const isRestrictedWorker = req.user.role === 'worker' && !req.user.can_view_billing

  const tasks = rows.map((t) => {
    const checklistCount = db.prepare('SELECT COUNT(*) AS total, SUM(completed) AS done FROM task_checklists WHERE task_id = ?').get(t.id)
    return {
      ...t,
      fee: isRestrictedWorker ? 0 : t.fee,
      required_skills: (() => { try { return JSON.parse(t.required_skills || '[]') } catch { return [] } })(),
      checklist_total: checklistCount?.total || 0,
      checklist_done: checklistCount?.done || 0,
    }
  })
  res.json({ tasks })
})

app.get('/api/tasks/:id', requireAuth, (req, res) => {
  const taskId = Number(req.params.id)
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId)
  if (!task) return res.status(404).json({ error: 'Task not found.' })

  // RLS check for workers
  if (req.user.role === 'worker' && task.assigned_to && task.assigned_to !== req.user.id) {
    return res.status(403).json({ error: 'Access denied: not assigned to this job.' })
  }
  res.json({ task: enrichTask(task, req.user) })
})

app.post('/api/tasks', requireAuth, (req, res) => {
  const b = req.body || {}
  const customer = sanitizeString(b.customer, 150)
  const location = sanitizeString(b.location, 250)
  const date = sanitizeString(b.date, 12)

  if (!date || !customer || !location) {
    return res.status(400).json({ error: 'Valid date, customer, and location are required.' })
  }

  const status = TASK_STATUSES.includes(b.status) ? b.status : (b.assigned_to ? 'Scheduled' : 'Unassigned')
  const priority = TASK_PRIORITIES.includes(b.priority) ? b.priority : 'Normal'
  const portalToken = crypto.randomBytes(16).toString('hex')
  const feedbackToken = crypto.randomBytes(16).toString('hex')
  const fee = sanitizeNumber(b.fee, 0, 0, 1000000)
  const taxRate = sanitizeNumber(b.tax_rate, 0, 0, 100)

  const info = db.prepare(
    `INSERT INTO tasks (
      date, scheduled_start, scheduled_end, sla_due_at, customer, customer_id, site_id, asset_id,
      location, lat, lng, fee, status, priority, assigned_to, prerequisite_task_id,
      recurrence_rule, estimated_minutes, required_skills, internal_notes, customer_notes,
      portal_token, feedback_token, tax_rate, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    date,
    sanitizeString(b.scheduled_start, 30),
    sanitizeString(b.scheduled_end, 30),
    sanitizeString(b.sla_due_at, 30),
    customer,
    b.customer_id ? Number(b.customer_id) : null,
    b.site_id ? Number(b.site_id) : null,
    b.asset_id ? Number(b.asset_id) : null,
    location,
    b.lat ? sanitizeNumber(b.lat) : null,
    b.lng ? sanitizeNumber(b.lng) : null,
    fee,
    status,
    priority,
    b.assigned_to ? Number(b.assigned_to) : null,
    b.prerequisite_task_id ? Number(b.prerequisite_task_id) : null,
    sanitizeString(b.recurrence_rule, 20) || 'none',
    sanitizeNumber(b.estimated_minutes, 60, 1, 1440),
    JSON.stringify(Array.isArray(b.required_skills) ? b.required_skills.map((s) => sanitizeString(s, 50)) : []),
    sanitizeString(b.internal_notes, 2000),
    sanitizeString(b.customer_notes, 2000),
    portalToken,
    feedbackToken,
    taxRate,
    req.user.id,
  )

  const taskId = info.lastInsertRowid
  if (Array.isArray(b.checklist)) {
    const ins = db.prepare('INSERT INTO task_checklists (task_id, title, sort_order) VALUES (?, ?, ?)')
    b.checklist.forEach((item, idx) => {
      const title = sanitizeString(typeof item === 'string' ? item : item?.title, 200)
      if (title) ins.run(taskId, title, idx)
    })
  }

  if (b.assigned_to) {
    createNotification({
      userId: Number(b.assigned_to),
      title: 'New Task Assigned',
      message: `You were assigned to #${taskId} (${customer}) on ${date}.`,
      link: `/tasks/${taskId}`,
    })
  }

  logAudit({ actorUserId: req.user.id, action: 'task.created', targetType: 'task', targetId: taskId })
  const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId)
  res.status(201).json({ task: enrichTask(created, req.user) })
})

app.patch('/api/tasks/:id', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id)
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId)
  if (!existing) return res.status(404).json({ error: 'Task not found.' })

  // RLS: Workers cannot modify tasks assigned to someone else
  if (req.user.role === 'worker' && existing.assigned_to && existing.assigned_to !== req.user.id) {
    return res.status(403).json({ error: 'Access denied: cannot update another technician\'s task.' })
  }

  const b = req.body || {}

  // Dependency check (#7)
  if (b.status && ['En Route', 'In Progress', 'Completed'].includes(b.status) && existing.prerequisite_task_id) {
    const prereq = db.prepare('SELECT status FROM tasks WHERE id = ?').get(existing.prerequisite_task_id)
    if (prereq && prereq.status !== 'Completed') {
      return res.status(400).json({ error: `Prerequisite task #${existing.prerequisite_task_id} must be Completed first.` })
    }
  }

  // Checklist completion gate (#3)
  if (b.status === 'Completed') {
    const incomplete = db.prepare('SELECT COUNT(*) AS cnt FROM task_checklists WHERE task_id = ? AND completed = 0').get(taskId)
    if (incomplete?.cnt > 0) {
      return res.status(400).json({ error: 'All SOP checklist items must be ticked off before completing this task.' })
    }
  }

  const nextStatus = b.status && TASK_STATUSES.includes(b.status) ? b.status : existing.status
  const nextPriority = b.priority && TASK_PRIORITIES.includes(b.priority) ? b.priority : existing.priority
  const nextPayment = b.payment_state && PAYMENT_STATES.includes(b.payment_state) ? b.payment_state : existing.payment_state
  const completedAt = nextStatus === 'Completed' && existing.status !== 'Completed' ? new Date().toISOString() : existing.completed_at

  // Billing protection: Workers cannot edit fees or payments without permission
  const canEditBilling = req.user.role !== 'worker' || req.user.can_view_billing

  db.prepare(
    `UPDATE tasks SET
      date = COALESCE(?, date),
      scheduled_start = COALESCE(?, scheduled_start),
      scheduled_end = COALESCE(?, scheduled_end),
      sla_due_at = COALESCE(?, sla_due_at),
      customer = COALESCE(?, customer),
      location = COALESCE(?, location),
      fee = COALESCE(?, fee),
      status = ?,
      priority = ?,
      assigned_to = ?,
      internal_notes = COALESCE(?, internal_notes),
      customer_notes = COALESCE(?, customer_notes),
      payment_state = ?,
      paid_amount = COALESCE(?, paid_amount),
      tax_rate = COALESCE(?, tax_rate),
      completed_at = ?
     WHERE id = ?`,
  ).run(
    b.date ? sanitizeString(b.date, 12) : null,
    b.scheduled_start ? sanitizeString(b.scheduled_start, 30) : null,
    b.scheduled_end ? sanitizeString(b.scheduled_end, 30) : null,
    b.sla_due_at ? sanitizeString(b.sla_due_at, 30) : null,
    b.customer ? sanitizeString(b.customer, 150) : null,
    b.location ? sanitizeString(b.location, 250) : null,
    canEditBilling && b.fee !== undefined ? sanitizeNumber(b.fee, existing.fee, 0, 1000000) : null,
    nextStatus,
    nextPriority,
    req.user.role !== 'worker' && b.assigned_to !== undefined ? (b.assigned_to ? Number(b.assigned_to) : null) : existing.assigned_to,
    b.internal_notes !== undefined ? sanitizeString(b.internal_notes, 2000) : null,
    b.customer_notes !== undefined ? sanitizeString(b.customer_notes, 2000) : null,
    canEditBilling ? nextPayment : existing.payment_state,
    canEditBilling && b.paid_amount !== undefined ? sanitizeNumber(b.paid_amount, existing.paid_amount, 0, 1000000) : null,
    canEditBilling && b.tax_rate !== undefined ? sanitizeNumber(b.tax_rate, existing.tax_rate, 0, 100) : null,
    completedAt,
    taskId,
  )

  // Recurring task generation (#4)
  if (nextStatus === 'Completed' && existing.status !== 'Completed' && existing.recurrence_rule !== 'none') {
    const d = new Date(existing.date)
    if (existing.recurrence_rule === 'daily') d.setDate(d.getDate() + 1)
    if (existing.recurrence_rule === 'weekly') d.setDate(d.getDate() + 7)
    if (existing.recurrence_rule === 'monthly') d.setMonth(d.getMonth() + 1)
    const nextDate = d.toISOString().slice(0, 10)
    db.prepare(
      `INSERT INTO tasks (date, customer, customer_id, site_id, asset_id, location, fee, status, priority, assigned_to, recurrence_rule, recurrence_parent_id, estimated_minutes, required_skills, portal_token, feedback_token, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nextDate, existing.customer, existing.customer_id, existing.site_id, existing.asset_id,
      existing.location, existing.fee, existing.priority, existing.assigned_to,
      existing.recurrence_rule, existing.id, existing.estimated_minutes, existing.required_skills,
      crypto.randomBytes(16).toString('hex'), crypto.randomBytes(16).toString('hex'), req.user.id,
    )
  }

  const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId)
  if (b.status && b.status !== existing.status) {
    const cust = existing.customer_id ? db.prepare('SELECT email FROM customers WHERE id = ?').get(existing.customer_id) : null
    await sendCustomerNotification({ task: updated, event: `task.${nextStatus.toLowerCase().replace(/\s+/g, '_')}`, recipientEmail: cust?.email || '' })
  }

  logAudit({ actorUserId: req.user.id, action: 'task.updated', targetType: 'task', targetId: taskId, details: { nextStatus, nextPriority } })
  res.json({ task: enrichTask(updated, req.user) })
})

app.delete('/api/tasks/:id', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  if (!req.user.can_delete_records && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Your account does not have delete permissions.' })
  }
  const taskId = Number(req.params.id)
  db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId)
  logAudit({ actorUserId: req.user.id, action: 'task.deleted', targetType: 'task', targetId: taskId })
  res.json({ ok: true })
})

// Checklists (#3)
app.post('/api/tasks/:id/checklists', requireAuth, (req, res) => {
  const taskId = Number(req.params.id)
  const title = sanitizeString(req.body?.title, 200)
  if (!title) return res.status(400).json({ error: 'Checklist title required.' })
  const info = db.prepare('INSERT INTO task_checklists (task_id, title) VALUES (?, ?)').run(taskId, title)
  res.status(201).json({ item: db.prepare('SELECT * FROM task_checklists WHERE id = ?').get(info.lastInsertRowid) })
})

app.patch('/api/tasks/:id/checklists/:itemId', requireAuth, (req, res) => {
  const { completed } = req.body || {}
  db.prepare('UPDATE task_checklists SET completed = ?, completed_by = ?, completed_at = ? WHERE id = ? AND task_id = ?')
    .run(completed ? 1 : 0, req.user.id, completed ? new Date().toISOString() : '', Number(req.params.itemId), Number(req.params.id))
  res.json({ ok: true })
})

// Time Tracking (#8)
app.post('/api/tasks/:id/clock-in', requireAuth, (req, res) => {
  const taskId = Number(req.params.id)
  const open = db.prepare("SELECT id FROM task_time_logs WHERE task_id = ? AND user_id = ? AND ended_at = ''").get(taskId, req.user.id)
  if (open) return res.status(400).json({ error: 'Already clocked in on this task.' })
  const info = db.prepare('INSERT INTO task_time_logs (task_id, user_id, started_at) VALUES (?, ?, ?)')
    .run(taskId, req.user.id, new Date().toISOString())
  res.status(201).json({ log: db.prepare('SELECT * FROM task_time_logs WHERE id = ?').get(info.lastInsertRowid) })
})

app.post('/api/tasks/:id/clock-out', requireAuth, (req, res) => {
  const taskId = Number(req.params.id)
  const open = db.prepare("SELECT * FROM task_time_logs WHERE task_id = ? AND user_id = ? AND ended_at = ''").get(taskId, req.user.id)
  if (!open) return res.status(400).json({ error: 'No active timer found.' })
  const endedAt = new Date().toISOString()
  const durationSeconds = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(open.started_at)) / 1000))
  db.prepare('UPDATE task_time_logs SET ended_at = ?, duration_seconds = ? WHERE id = ?')
    .run(endedAt, durationSeconds, open.id)
  res.json({ ok: true, duration_seconds: durationSeconds })
})

// Photos & Receipts (#9, #30)
app.post('/api/tasks/:id/photos', requireAuth, (req, res) => {
  const kind = ['before', 'after', 'receipt'].includes(req.body?.kind) ? req.body.kind : 'after'
  const dataUrl = sanitizeDataUrl(req.body?.data_url)
  const caption = sanitizeString(req.body?.caption, 200)
  const amount = sanitizeNumber(req.body?.amount, 0, 0, 100000)

  if (!dataUrl) return res.status(400).json({ error: 'Valid image file required.' })
  const info = db.prepare('INSERT INTO task_photos (task_id, user_id, kind, data_url, caption, amount) VALUES (?, ?, ?, ?, ?, ?)')
    .run(Number(req.params.id), req.user.id, kind, dataUrl, caption, amount)
  res.status(201).json({ photo: db.prepare('SELECT * FROM task_photos WHERE id = ?').get(info.lastInsertRowid) })
})

// Parts used (#26)
app.post('/api/tasks/:id/parts', requireAuth, (req, res) => {
  const taskId = Number(req.params.id)
  const itemName = sanitizeString(req.body?.item_name, 100)
  const quantity = sanitizeNumber(req.body?.quantity, 1, 1, 10000)
  const unitPrice = sanitizeNumber(req.body?.unit_price, 0, 0, 100000)
  const inventoryItemId = req.body?.inventory_item_id ? Number(req.body.inventory_item_id) : null

  if (!itemName) return res.status(400).json({ error: 'Valid item name required.' })
  const info = db.prepare(
    'INSERT INTO task_parts (task_id, inventory_item_id, item_name, quantity, unit_price, added_by) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(taskId, inventoryItemId, itemName, quantity, unitPrice, req.user.id)
  if (inventoryItemId) {
    db.prepare('UPDATE inventory_items SET quantity = MAX(0, quantity - ?) WHERE id = ?')
      .run(quantity, inventoryItemId)
  }
  res.status(201).json({ part: db.prepare('SELECT * FROM task_parts WHERE id = ?').get(info.lastInsertRowid) })
})

// Digital Signature (#15)
app.post('/api/tasks/:id/signature', requireAuth, (req, res) => {
  const signatureData = sanitizeDataUrl(req.body?.signature_data)
  const signedBy = sanitizeString(req.body?.signed_by, 100)
  if (!signatureData || !signedBy) return res.status(400).json({ error: 'Valid signature image and signer name required.' })
  db.prepare('UPDATE tasks SET signature_data = ?, signed_by = ?, signed_at = ? WHERE id = ?')
    .run(signatureData, signedBy, new Date().toISOString(), Number(req.params.id))
  res.json({ ok: true })
})

// GPS Check-in (#22)
app.post('/api/tasks/:id/checkin', requireAuth, (req, res) => {
  const lat = sanitizeNumber(req.body?.lat, 0, -90, 90)
  const lng = sanitizeNumber(req.body?.lng, 0, -180, 180)
  db.prepare('UPDATE tasks SET gps_checkin_lat = ?, gps_checkin_lng = ?, gps_checkin_at = ? WHERE id = ?')
    .run(lat, lng, new Date().toISOString(), Number(req.params.id))
  res.json({ ok: true })
})

// Printable Branded Invoice / Work Order (#28, #41) - Fully HTML escaped against XSS
app.get('/api/tasks/:id/invoice', requireAuth, (req, res) => {
  const task = enrichTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(req.params.id)), req.user)
  if (!task) return res.status(404).send('Not found')
  const settings = getSettingsMap()
  const partsTotal = task.parts.reduce((s, p) => s + p.quantity * p.unit_price, 0)
  const subtotal = Number(task.fee || 0) + partsTotal
  const tax = subtotal * (Number(task.tax_rate || 0) / 100)
  const total = subtotal + tax

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.send(`<!doctype html><html><head><title>Invoice #${escapeHtml(task.id)}</title>
    <style>body{font-family:sans-serif;max-width:800px;margin:40px auto;color:#111}
    .hdr{display:flex;justify-content:space-between;border-bottom:3px solid ${escapeHtml(settings.brand_color || '#dc2626')};padding-bottom:16px}
    table{width:100%;border-collapse:collapse;margin:24px 0}th,td{border-bottom:1px solid #ddd;padding:10px;text-align:left}
    .tot{text-align:right;font-size:1.2em;font-weight:bold}@media print{button{display:none}}</style></head>
    <body><div class="hdr"><div><h1>${escapeHtml(settings.company_name)}</h1><p>${escapeHtml(settings.company_address || '')}<br/>Tax ID: ${escapeHtml(settings.company_tax_id || 'N/A')}</p></div>
    <div><h2>INVOICE #${escapeHtml(task.id)}</h2><p>Date: ${escapeHtml(task.date)}<br/>Status: ${escapeHtml(task.payment_state)}</p></div></div>
    <p><strong>Bill To:</strong> ${escapeHtml(task.customer)}<br/><strong>Location:</strong> ${escapeHtml(task.location)}</p>
    <table><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
    <tr><td>Service Fee (${escapeHtml(task.customer_notes || 'Field Service')})</td><td>1</td><td>$${Number(task.fee || 0).toFixed(2)}</td></tr>
    ${task.parts.map((p) => `<tr><td>${escapeHtml(p.item_name)}</td><td>${escapeHtml(p.quantity)}</td><td>$${(p.quantity * p.unit_price).toFixed(2)}</td></tr>`).join('')}
    </tbody></table>
    <div class="tot">Subtotal: $${subtotal.toFixed(2)}<br/>Tax (${escapeHtml(task.tax_rate || 0)}%): $${tax.toFixed(2)}<br/>Total: $${total.toFixed(2)}</div>
    ${task.signature_data ? `<p><strong>Signed by ${escapeHtml(task.signed_by)}:</strong><br/><img src="${task.signature_data}" height="60"/></p>` : ''}
    <button onclick="window.print()">Print / Save as PDF</button></body></html>`)
})

// Templates (#5)
app.get('/api/templates', requireAuth, (req, res) => {
  res.json({ templates: db.prepare('SELECT * FROM task_templates ORDER BY name ASC').all() })
})

app.post('/api/templates', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const description = sanitizeString(req.body?.description, 500)
  const priority = TASK_PRIORITIES.includes(req.body?.priority) ? req.body.priority : 'Normal'
  const estimatedMinutes = sanitizeNumber(req.body?.estimated_minutes, 60, 1, 1440)
  const defaultFee = sanitizeNumber(req.body?.default_fee, 0, 0, 100000)
  const checklist = Array.isArray(req.body?.checklist) ? req.body.checklist.map((c) => sanitizeString(c, 200)) : []
  const requiredSkills = Array.isArray(req.body?.required_skills) ? req.body.required_skills.map((s) => sanitizeString(s, 50)) : []

  if (!name) return res.status(400).json({ error: 'Template name required.' })
  const info = db.prepare(
    'INSERT INTO task_templates (name, description, priority, estimated_minutes, checklist, default_fee, required_skills) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(name, description, priority, estimatedMinutes, JSON.stringify(checklist), defaultFee, JSON.stringify(requiredSkills))
  res.status(201).json({ template: db.prepare('SELECT * FROM task_templates WHERE id = ?').get(info.lastInsertRowid) })
})

app.delete('/api/templates/:id', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  db.prepare('DELETE FROM task_templates WHERE id = ?').run(Number(req.params.id))
  res.json({ ok: true })
})

// --- CRM & CLIENT PORTAL (#11 - #14, #17, #18) ---
app.get('/api/customers', requireAuth, (req, res) => {
  const customers = db.prepare('SELECT * FROM customers ORDER BY name ASC').all()
  const sites = db.prepare('SELECT * FROM customer_sites').all()
  res.json({
    customers: customers.map((c) => ({ ...c, sites: sites.filter((s) => s.customer_id === c.id) })),
  })
})

app.post('/api/customers', requireAuth, (req, res) => {
  const name = sanitizeString(req.body?.name, 150)
  const email = sanitizeEmail(req.body?.email) || ''
  const phone = sanitizeString(req.body?.phone, 30)
  const billingAddress = sanitizeString(req.body?.billing_address, 300)
  const notes = sanitizeString(req.body?.notes, 1000)

  if (!name) return res.status(400).json({ error: 'Valid customer name required.' })
  const info = db.prepare('INSERT INTO customers (name, email, phone, billing_address, notes) VALUES (?, ?, ?, ?, ?)')
    .run(name, email, phone, billingAddress, notes)
  res.status(201).json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid) })
})

app.post('/api/customers/:id/sites', requireAuth, (req, res) => {
  const siteName = sanitizeString(req.body?.site_name, 100)
  const address = sanitizeString(req.body?.address, 250)
  const lat = req.body?.lat ? sanitizeNumber(req.body.lat, 0, -90, 90) : null
  const lng = req.body?.lng ? sanitizeNumber(req.body.lng, 0, -180, 180) : null
  const notes = sanitizeString(req.body?.notes, 500)

  if (!siteName || !address) return res.status(400).json({ error: 'Site name and address required.' })
  const info = db.prepare('INSERT INTO customer_sites (customer_id, site_name, address, lat, lng, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(Number(req.params.id), siteName, address, lat, lng, notes)
  res.status(201).json({ site: db.prepare('SELECT * FROM customer_sites WHERE id = ?').get(info.lastInsertRowid) })
})

app.get('/api/customers/:id/history', requireAuth, (req, res) => {
  const tasks = db.prepare('SELECT * FROM tasks WHERE customer_id = ? ORDER BY date DESC').all(Number(req.params.id))
  const assets = db.prepare('SELECT * FROM assets WHERE customer_id = ?').all(Number(req.params.id))
  res.json({ tasks, assets })
})

app.get('/api/assets', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT a.*, c.name AS customer_name FROM assets a LEFT JOIN customers c ON c.id = a.customer_id ORDER BY a.id DESC').all()
  res.json({ assets: rows })
})

app.post('/api/assets', requireAuth, (req, res) => {
  const customerId = Number(req.body?.customer_id)
  const siteId = req.body?.site_id ? Number(req.body.site_id) : null
  const name = sanitizeString(req.body?.name, 150)
  const serialNumber = sanitizeString(req.body?.serial_number, 100)
  const model = sanitizeString(req.body?.model, 100)
  const warrantyExpires = sanitizeString(req.body?.warranty_expires, 20)
  const maintenanceLog = sanitizeString(req.body?.maintenance_log, 2000)

  if (!customerId || !name) return res.status(400).json({ error: 'Customer and asset name required.' })
  const info = db.prepare(
    'INSERT INTO assets (customer_id, site_id, name, serial_number, model, warranty_expires, maintenance_log) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(customerId, siteId, name, serialNumber, model, warrantyExpires, maintenanceLog)
  res.status(201).json({ asset: db.prepare('SELECT * FROM assets WHERE id = ?').get(info.lastInsertRowid) })
})

// Public Read-Only Client Portal & Feedback (#17, #18) with rate limiting
app.get('/api/portal/:token', publicPortalLimiter, (req, res) => {
  const token = sanitizeString(req.params.token, 64)
  const task = db.prepare('SELECT id, date, customer, location, status, priority, customer_notes, fee, payment_state, signed_by, signed_at, completed_at FROM tasks WHERE portal_token = ?')
    .get(token)
  if (!task) return res.status(404).json({ error: 'Portal link not found or expired.' })
  res.json({ task, company: getSettingsMap().company_name })
})

app.post('/api/feedback/:token', publicPortalLimiter, (req, res) => {
  const token = sanitizeString(req.params.token, 64)
  const num = sanitizeNumber(req.body?.rating, null, 1, 5)
  const comment = sanitizeString(req.body?.comment, 1000)
  if (!num) return res.status(400).json({ error: 'Rating 1-5 required.' })
  const info = db.prepare('UPDATE tasks SET feedback_rating = ?, feedback_comment = ? WHERE feedback_token = ?')
    .run(num, comment, token)
  if (info.changes === 0) return res.status(404).json({ error: 'Feedback link not found or expired.' })
  res.json({ ok: true })
})

// --- QUOTES & INVENTORY (#25, #26, #27) ---
app.get('/api/quotes', requireAuth, (req, res) => {
  res.json({ quotes: db.prepare('SELECT * FROM quotes ORDER BY id DESC').all() })
})

app.post('/api/quotes', requireAuth, (req, res) => {
  const title = sanitizeString(req.body?.title, 150)
  const customerId = req.body?.customer_id ? Number(req.body.customer_id) : null
  const items = Array.isArray(req.body?.items) ? req.body.items.map((i) => ({
    desc: sanitizeString(i.desc, 150),
    qty: sanitizeNumber(i.qty, 1, 1, 10000),
    price: sanitizeNumber(i.price, 0, 0, 1000000),
  })) : []
  const taxRate = sanitizeNumber(req.body?.tax_rate, 0, 0, 100)

  if (!title) return res.status(400).json({ error: 'Quote title required.' })
  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0)
  const total = subtotal * (1 + taxRate / 100)
  const info = db.prepare(
    'INSERT INTO quotes (customer_id, title, items, subtotal, tax_rate, total, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(customerId, title, JSON.stringify(items), subtotal, taxRate, total, req.user.id)
  res.status(201).json({ quote: db.prepare('SELECT * FROM quotes WHERE id = ?').get(info.lastInsertRowid) })
})

app.post('/api/quotes/:id/convert', requireAuth, (req, res) => {
  const quote = db.prepare('SELECT * FROM quotes WHERE id = ?').get(Number(req.params.id))
  if (!quote) return res.status(404).json({ error: 'Quote not found.' })
  const customer = quote.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(quote.customer_id) : null
  const info = db.prepare(
    `INSERT INTO tasks (date, customer, customer_id, location, fee, status, tax_rate, portal_token, feedback_token, created_by)
     VALUES (?, ?, ?, ?, ?, 'Scheduled', ?, ?, ?, ?)`,
  ).run(
    new Date().toISOString().slice(0, 10),
    customer?.name || quote.title,
    quote.customer_id,
    customer?.billing_address || 'TBD',
    quote.subtotal,
    quote.tax_rate,
    crypto.randomBytes(16).toString('hex'),
    crypto.randomBytes(16).toString('hex'),
    req.user.id,
  )
  db.prepare("UPDATE quotes SET status = 'Converted', task_id = ? WHERE id = ?").run(info.lastInsertRowid, quote.id)
  res.json({ taskId: info.lastInsertRowid })
})

app.get('/api/inventory', requireAuth, (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM inventory_items ORDER BY name ASC').all() })
})

app.post('/api/inventory', requireAuth, (req, res) => {
  const sku = sanitizeString(req.body?.sku, 50)
  const name = sanitizeString(req.body?.name, 100)
  const category = sanitizeString(req.body?.category, 50) || 'General'
  const quantity = sanitizeNumber(req.body?.quantity, 0, 0, 100000)
  const minStock = sanitizeNumber(req.body?.min_stock, 5, 0, 10000)
  const unitCost = sanitizeNumber(req.body?.unit_cost, 0, 0, 100000)
  const location = sanitizeString(req.body?.location, 100) || 'Warehouse'

  if (!name) return res.status(400).json({ error: 'Item name required.' })
  const info = db.prepare(
    'INSERT INTO inventory_items (sku, name, category, quantity, min_stock, unit_cost, location) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(sku, name, category, quantity, minStock, unitCost, location)
  res.status(201).json({ item: db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(info.lastInsertRowid) })
})

app.patch('/api/inventory/:id', requireAuth, (req, res) => {
  const quantity = req.body?.quantity !== undefined ? sanitizeNumber(req.body.quantity, 0, 0, 100000) : null
  const minStock = req.body?.min_stock !== undefined ? sanitizeNumber(req.body.min_stock, 0, 0, 10000) : null
  const unitCost = req.body?.unit_cost !== undefined ? sanitizeNumber(req.body.unit_cost, 0, 0, 100000) : null

  db.prepare('UPDATE inventory_items SET quantity = COALESCE(?, quantity), min_stock = COALESCE(?, min_stock), unit_cost = COALESCE(?, unit_cost) WHERE id = ?')
    .run(quantity, minStock, unitCost, Number(req.params.id))
  res.json({ ok: true })
})

// --- ANALYTICS, EXPORTS, SEARCH, NOTIFICATIONS, AUDIT, SETTINGS, BACKUP ---
app.get('/api/analytics/dashboard', requireAuth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10)
  const monthPrefix = today.slice(0, 7)
  const openTasks = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE status != 'Completed'").get().c
  const overdueTasks = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE status != 'Completed' AND date < ?").get(today).c
  const todayCompletions = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE status = 'Completed' AND completed_at LIKE ?").get(`${today}%`).c

  const isRestrictedWorker = req.user.role === 'worker' && !req.user.can_view_billing
  const monthlyRevenue = isRestrictedWorker
    ? 0
    : (db.prepare("SELECT COALESCE(SUM(fee), 0) AS rev FROM tasks WHERE date LIKE ? AND payment_state = 'Paid'").get(`${monthPrefix}%`).rev)

  const lowStockCount = db.prepare('SELECT COUNT(*) AS c FROM inventory_items WHERE quantity <= min_stock').get().c

  const productivity = db.prepare(
    `SELECT u.id, u.name,
      COUNT(t.id) AS total_tasks,
      SUM(CASE WHEN t.status = 'Completed' THEN 1 ELSE 0 END) AS completed_tasks,
      COALESCE(SUM(t.estimated_minutes), 0) AS estimated_minutes
     FROM users u LEFT JOIN tasks t ON t.assigned_to = u.id
     WHERE u.active = 1 GROUP BY u.id`,
  ).all()

  res.json({
    kpis: { openTasks, overdueTasks, todayCompletions, monthlyRevenue, lowStockCount },
    productivity,
  })
})

app.get('/api/export/:type', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const type = req.params.type
  let rows = []
  if (type === 'tasks' || type === 'invoices') rows = db.prepare('SELECT id, date, customer, location, status, priority, fee, payment_state, created_at FROM tasks').all()
  else if (type === 'customers') rows = db.prepare('SELECT * FROM customers').all()
  else if (type === 'time_logs') rows = db.prepare('SELECT * FROM task_time_logs').all()
  else return res.status(400).json({ error: 'Unknown export type.' })

  const headers = rows.length ? Object.keys(rows[0]) : ['empty']
  const csv = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')),
  ].join('\n')

  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="taskit-${type}.csv"`)
  res.send(csv)
})

app.get('/api/search', requireAuth, (req, res) => {
  const rawQ = sanitizeString(req.query.q, 100)
  if (!rawQ) return res.json({ tasks: [], customers: [], users: [] })
  const q = `%${rawQ}%`
  const tasks = db.prepare('SELECT id, date, customer, location, status FROM tasks WHERE customer LIKE ? OR location LIKE ? LIMIT 10').all(q, q)
  const customers = db.prepare('SELECT id, name, email, phone FROM customers WHERE name LIKE ? OR email LIKE ? LIMIT 10').all(q, q)
  const users = db.prepare('SELECT id, name, email, role FROM users WHERE name LIKE ? OR email LIKE ? LIMIT 10').all(q, q)
  res.json({ tasks, customers, users })
})

app.get('/api/notifications', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id)
  res.json({ notifications: rows })
})

app.post('/api/notifications/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id)
  res.json({ ok: true })
})

app.get('/api/audit-log', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const rows = db.prepare(
    'SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT 100',
  ).all()
  res.json({ logs: rows })
})

app.get('/api/settings', requireAuth, (req, res) => {
  res.json({ settings: getSettingsMap() })
})

app.put('/api/settings', requireAuth, requireRole('superuser'), (req, res) => {
  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  for (const [k, v] of Object.entries(req.body || {})) {
    const safeKey = sanitizeString(k, 50)
    const safeVal = sanitizeString(v, 1000)
    if (safeKey) {
      upsert.run(safeKey, safeVal)
    }
  }
  logAudit({ actorUserId: req.user.id, action: 'settings.updated', targetType: 'settings' })
  res.json({ settings: getSettingsMap() })
})

app.get('/api/backup', requireAuth, requireRole('superuser'), async (req, res) => {
  const backupPath = path.join(path.dirname(databasePath), `backup-${Date.now()}.sqlite`)
  await db.backup(backupPath)
  res.download(backupPath, 'taskit-backup.sqlite', () => {
    fs.unlink(backupPath, () => {})
  })
})

const distDir = path.join(projectRoot, 'dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { dotfiles: 'deny', index: false }))
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'))
  })
}

// 8. Global Error Handler - Disables verbose stack traces in production
app.use((err, _req, res, _next) => {
  if (!isProduction) {
    console.error(err)
  }
  res.status(err.status || 500).json({
    error: isProduction ? 'An unexpected internal server error occurred.' : err.message,
  })
})

await bootstrapFirstOwner()
app.listen(port, () => {
  if (!isProduction) {
    console.info(`TaskIT server listening on http://localhost:${port}`)
  }
})
