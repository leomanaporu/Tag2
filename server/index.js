import 'dotenv/config'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import helmet from 'helmet'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { db, initDb, getDefaultCompanyId, getSettingsMap, projectRoot, databasePath } from './db.js'
import {
  enforceWorkspacePlan,
  expireWorkspaceIfNeeded,
  getCompany,
  getEntitlements,
  isLimitReached,
  requireLimit,
} from './entitlements.js'
import { verifyCaptcha } from './captcha.js'
import { sendVerificationEmail } from './email.js'
import { BILLING_CURRENCY, calculatePrice, PRICE_OPTIONS } from './pricing.js'
import { generateBase32Secret, verifyTOTP } from './totp.js'
import { logAudit, createNotification, sendCustomerNotification } from './notifications.js'
import { escapeHtml, sanitizeString, sanitizeEmail, sanitizeNumber, sanitizeDataUrl } from './sanitize.js'
import { OAuth2Client } from 'google-auth-library'

const scrypt = promisify(crypto.scrypt)
const port = Number(process.env.PORT || 3001)
const isProduction = process.env.NODE_ENV === 'production'
const sessionLifetime = 12 * 60 * 60 * 1000
const cookieName = 'taskit.sid'

initDb()

const TASK_STATUSES = [
  'In Action',
  'Cancelled',
  'Finished',
]
const TASK_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']
const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Overdue']
const ONLINE_ACCOUNT_WINDOW_MS = 10 * 60 * 1000
const TRACKED_PAGE_NAMES = new Set([
  'Dashboard', 'Tasks', 'Cancelled Jobs', 'Finished Jobs', 'Task Details',
  'Expenses', 'Team', 'Settings', 'Report', 'Help', 'Database',
])
const sanitizeUsername = (value) => {
  const username = String(value || '').trim().toLowerCase()
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) ? username : ''
}
const usernameFromEmail = (email) => sanitizeUsername(String(email || '').split('@')[0])
const createSelfSignupUsername = (email) => {
  const base = usernameFromEmail(email) || 'admin'
  let username
  do {
    username = `${base.slice(0, 24)}-${crypto.randomBytes(3).toString('hex')}`
  } while (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username))
  return username
}
const SELF_SERVE_TRIAL_MS = 3 * 24 * 60 * 60 * 1000
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000
const personalEmailDomains = new Set([
  'aol.com', 'fastmail.com', 'fastmail.fm', 'gmail.com', 'gmx.com', 'gmx.net',
  'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'icloud.com', 'live.com',
  'live.co.uk', 'mac.com', 'mail.com', 'me.com', 'msn.com', 'outlook.com',
  'outlook.co.uk', 'pm.me', 'proton.me', 'protonmail.com', 'tutanota.com',
  'yahoo.com', 'yahoo.co.uk', 'yahoo.ca', 'yahoo.com.au', 'yahoo.de', 'yahoo.fr',
  'yahoo.co.jp', 'yandex.com', 'yandex.ru',
])
const isPersonalEmailDomain = (domain) => personalEmailDomains.has(domain.toLowerCase())
const hasVerifiedSelfSignupDomain = (domain, exceptUserId = null) => Boolean(db.prepare(
  `SELECT 1 FROM companies c
   JOIN users u ON u.company_id = c.id AND u.role = 'admin'
   WHERE c.source = 'self_signup'
     AND u.email_verified_at IS NOT NULL
     AND lower(substr(u.email, instr(u.email, '@') + 1)) = ?
     AND (? IS NULL OR u.id != ?)
   LIMIT 1`,
).get(domain.toLowerCase(), exceptUserId, exceptUserId))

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

const createUser = async ({
  name,
  email,
  username,
  password,
  role,
  createdBy = null,
  companyId = getDefaultCompanyId(),
  mustChangePassword = false,
  companySerialVerified = true,
  emailVerifiedAt = new Date().toISOString(),
}) => {
  const passwordHash = await hashPassword(password)
  return db.prepare(
     `INSERT INTO users (
       company_id, name, email, username, password_hash, role, created_by,
       must_change_password, company_serial_verified, email_verified_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      companyId,
      name.trim(),
      email.trim().toLowerCase(),
      username,
      passwordHash,
      role,
      createdBy,
      mustChangePassword ? 1 : 0,
      companySerialVerified ? 1 : 0,
      emailVerifiedAt,
    )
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
    username: usernameFromEmail(email),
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
    "INSERT INTO sessions (token_hash, user_id, device_info, ip_address, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, datetime('now'), ?, ?)",
  ).run(tokenHash, userId, deviceInfo, ipAddress, Date.now() + sessionLifetime, Date.now())
  return token
}

const sanitizeUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  active: Boolean(u.active),
  username: u.username,
  company_serial_verified: Boolean(u.company_serial_verified),
  approval_status: u.approval_status || 'approved',
  must_change_password: Boolean(u.must_change_password),
  skills: (() => { try { return JSON.parse(u.skills || '[]') } catch { return [] } })(),
  hourly_rate: Number(u.hourly_rate || 0),
  totp_enabled: Boolean(u.totp_enabled),
  can_view_billing: Boolean(u.can_view_billing),
  can_delete_records: Boolean(u.can_delete_records),
  company_id: u.company_id,
  created_at: u.created_at,
})

const requireAuth = (request, response, next) => {
  const token = cookieToken(request)
  if (!token) return response.status(401).json({ error: 'Authentication required.' })
  const tokenHash = hashToken(token)
  const row = db.prepare(
    `SELECT s.token_hash, s.expires_at, s.superuser_verified_at, u.*, c.active AS company_active
     FROM sessions s JOIN users u ON u.id = s.user_id
     JOIN companies c ON c.id = u.company_id
     WHERE s.token_hash = ?`,
  ).get(tokenHash)

  if (!row || row.expires_at < Date.now() || !row.active || !row.company_active) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
    response.clearCookie(cookieName, { path: '/' })
    return response.status(401).json({ error: 'Session expired or account deactivated.' })
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(Date.now(), tokenHash)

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
  return enforceWorkspacePlan(request, response, next)
}

const requireRole = (...roles) => (request, response, next) => {
  if (!request.user || !roles.includes(request.user.role)) {
    return response.status(403).json({ error: 'Insufficient permissions.' })
  }
  next()
}

const workerAccountLimit = requireLimit('maxWorkers', (request) => db.prepare(
  "SELECT COUNT(*) AS count FROM users WHERE company_id = ? AND role = 'worker'",
).get(request.user.company_id).count)
const requireWorkerCapacity = (request, response, next) => {
  if (request.user.role === 'superuser' || ['admin', 'superuser'].includes(request.body?.role)) {
    return next()
  }
  return workerAccountLimit(request, response, next)
}

const tenantRecordExists = (table, id, companyId) => {
  const allowedTables = new Set([
    'users', 'customers', 'customer_sites', 'assets', 'tasks',
    'inventory_items', 'quotes', 'task_templates', 'worker_availability',
  ])
  if (!allowedTables.has(table)) throw new Error('Unsupported tenant table.')
  return Boolean(db.prepare(`SELECT id FROM ${table} WHERE id = ? AND company_id = ?`).get(id, companyId))
}

const SUPERUSER_DB_REAUTH_WINDOW_MS = 15 * 60 * 1000
const DB_PAGE_SIZE_MAX = 100
const DB_QUERY_ROW_MAX = 500
const isSensitiveDbColumn = (name) => /(?:password_hash|serial_hash|token_hash|reset_token_hash|totp_secret|secret)/i.test(name)
const quoteIdentifier = (identifier) => `"${String(identifier).replace(/"/g, '""')}"`

class DatabaseAdminError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const requireRecentSuperuserConfirmation = (request, response, next) => {
  const session = db.prepare('SELECT superuser_verified_at FROM sessions WHERE token_hash = ?')
    .get(request.sessionHash)
  const verifiedAt = Number(session?.superuser_verified_at || 0)
  if (!session || verifiedAt <= 0 || Date.now() - verifiedAt > SUPERUSER_DB_REAUTH_WINDOW_MS || verifiedAt > Date.now() + 60_000) {
    return response.status(403).json({
      error: 'Confirm your password again before using Database Inspector.',
      code: 'SUPERUSER_REAUTH_REQUIRED',
    })
  }
  next()
}

const getAdminDbTable = (tableName) => {
  if (typeof tableName !== 'string') return null
  const table = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? AND name NOT LIKE 'sqlite_%'",
  ).get(tableName)
  if (!table) return null
  const columns = db.prepare(`PRAGMA table_info(${quoteIdentifier(table.name)})`).all()
  return {
    name: table.name,
    columns,
    primaryKey: columns.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk),
  }
}

const redactDbRow = (row, columns) => Object.fromEntries(
  columns.map((column) => {
    const value = row[column.name]
    if (isSensitiveDbColumn(column.name)) return [column.name, value == null ? value : '[REDACTED]']
    if (Buffer.isBuffer(value)) return [column.name, `[BLOB ${value.length} bytes]`]
    return [column.name, value]
  }),
)

const normalizeDbRowInput = (row, columns) => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new TypeError('Row data must be an object.')
  }
  const columnsByName = new Map(columns.map((column) => [column.name, column]))
  const entries = Object.entries(row)
  const unknownColumn = entries.find(([name]) => !columnsByName.has(name))
  if (unknownColumn) throw new TypeError(`Unknown column: ${unknownColumn[0]}`)
  const sensitiveColumn = entries.find(([name]) => isSensitiveDbColumn(name))
  if (sensitiveColumn) throw new TypeError(`Sensitive column cannot be changed through the table editor: ${sensitiveColumn[0]}`)
  const invalidValue = entries.find(([, value]) => value !== null && !['string', 'number', 'boolean'].includes(typeof value))
  if (invalidValue) throw new TypeError(`Unsupported value for column: ${invalidValue[0]}`)
  return entries.map(([name, value]) => [name, typeof value === 'boolean' ? Number(value) : value])
}

const getDbRowId = (column, value) => {
  if (column.type?.toUpperCase().includes('INT')) {
    const numericValue = Number(value)
    if (!Number.isSafeInteger(numericValue)) throw new TypeError('Row id must be a safe integer.')
    return numericValue
  }
  return String(value)
}

const assertDbAdminSessionIntact = (request) => {
  let user
  let session
  try {
    user = db.prepare('SELECT role, active FROM users WHERE id = ?').get(request.user.id)
    session = db.prepare('SELECT user_id, superuser_verified_at FROM sessions WHERE token_hash = ?')
      .get(request.sessionHash)
  } catch {
    throw new Error('The active superuser account and session must remain intact.')
  }
  const verifiedAt = Number(session?.superuser_verified_at || 0)
  if (
    user?.role !== 'superuser'
    || !user.active
    || session?.user_id !== request.user.id
    || verifiedAt <= 0
    || Date.now() - verifiedAt > SUPERUSER_DB_REAUTH_WINDOW_MS
    || verifiedAt > Date.now() + 60_000
  ) {
    throw new DatabaseAdminError(403, 'The active superuser account and session must remain intact.')
  }
}

const auditDatabaseAction = (request, action, details) => logAudit({
  actorUserId: request.user.id,
  action,
  targetType: 'database',
  details,
  ipAddress: request.ip,
})

const leadingSqlKeyword = (sql) => {
  let remaining = sql.trimStart()
  while (remaining.startsWith('--') || remaining.startsWith('/*')) {
    if (remaining.startsWith('--')) {
      const newline = remaining.indexOf('\n')
      if (newline < 0) return ''
      remaining = remaining.slice(newline + 1).trimStart()
    } else {
      const end = remaining.indexOf('*/', 2)
      if (end < 0) return ''
      remaining = remaining.slice(end + 2).trimStart()
    }
  }
  return remaining.match(/^([a-z]+)/i)?.[1]?.toUpperCase() || ''
}

const collectSqlRows = (statement, maxRows) => {
  const rows = []
  let truncated = false
  for (const row of statement.iterate()) {
    if (rows.length === maxRows) {
      truncated = true
      break
    }
    rows.push(Object.fromEntries(Object.entries(row).map(([key, value]) => [
      key,
      Buffer.isBuffer(value) ? `[BLOB ${value.length} bytes]` : value,
    ])))
  }
  return { rows, truncated }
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
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${String(req.body?.username || req.body?.email || '').toLowerCase().trim()}`,
  message: { error: 'Too many login attempts. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
})

const publicRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isProduction ? 10 : 100,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { error: 'Too many registration attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
})

const captchaGuard = (req, res, next) => {
  verifyCaptcha(String(req.body?.captchaToken || ''), req.ip)
    .then((verified) => {
      if (!verified) return res.status(400).json({ error: 'CAPTCHA verification failed.' })
      return next()
    })
    .catch((error) => {
      console.error('CAPTCHA verification unavailable:', error.message)
      return res.status(503).json({ error: 'CAPTCHA verification is unavailable.' })
    })
}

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

app.get('/api/pricing', (_req, res) => {
  res.json({
    currency: BILLING_CURRENCY,
    plans: Object.keys(PRICE_OPTIONS).map((period) => calculatePrice(period)),
  })
})

// --- AUTH & SECURITY (#31 - #37) ---
const googleClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim()
const googleOAuth = googleClientId ? new OAuth2Client(googleClientId) : null

const genericRegistrationMessage = 'If registration can be completed, a verification email will be sent. Your 3-day trial starts after you verify your email.'

const issueEmailVerification = async ({ userId, email }) => {
  const rawToken = crypto.randomBytes(32).toString('base64url')
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
  const now = Date.now()
  db.transaction(() => {
    db.prepare(
      'UPDATE email_verification_tokens SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL',
    ).run(now, userId)
    db.prepare('DELETE FROM email_verification_tokens WHERE expires_at < ? OR revoked_at < ?')
      .run(now, now - EMAIL_VERIFICATION_TTL_MS)
    db.prepare(
      'INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
    ).run(userId, tokenHash, now + EMAIL_VERIFICATION_TTL_MS)
  })()

  const configuredOrigin = String(process.env.TASKIT_APP_ORIGIN || '').trim()
  if (!configuredOrigin && isProduction) {
    throw new Error('TASKIT_APP_ORIGIN must be configured to send verification emails in production.')
  }
  const appUrl = new URL(configuredOrigin || `http://localhost:${port}`)
  if (appUrl.pathname !== '/' || appUrl.search || appUrl.hash || appUrl.username || appUrl.password) {
    throw new Error('TASKIT_APP_ORIGIN must contain only the application origin.')
  }
  if (isProduction && appUrl.protocol !== 'https:') {
    throw new Error('TASKIT_APP_ORIGIN must use HTTPS in production.')
  }
  const verificationUrl = new URL('/verify-email', appUrl.origin)
  verificationUrl.searchParams.set('token', rawToken)
  await sendVerificationEmail({ recipient: email, verificationUrl: verificationUrl.toString() })
}

app.post('/api/register', publicRegistrationLimiter, loginLimiter, captchaGuard, async (req, res) => {
  const companyName = sanitizeString(req.body?.companyName, 100)
  const name = sanitizeString(req.body?.name, 100)
  const email = sanitizeEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const termsAccepted = req.body?.termsAccepted === true || req.body?.termsAccepted === 'true'
  if (
    companyName.length < 2
    || name.length < 2
    || !email
    || password.length < 12
    || password.length > 200
    || !termsAccepted
  ) {
    return res.status(400).json({
      error: 'Enter a company name, your name, a valid email, a password of at least 12 characters, and accept the Terms.',
    })
  }

  const existingUser = db.prepare(
    `SELECT u.id, u.email_verified_at, c.source
     FROM users u JOIN companies c ON c.id = u.company_id
     WHERE u.email = ? COLLATE NOCASE`,
  ).get(email)
  if (existingUser) {
    if (!existingUser.email_verified_at && existingUser.source === 'self_signup') {
      try {
        await issueEmailVerification({ userId: existingUser.id, email })
      } catch (error) {
        console.error('Could not send TaskIT verification email:', error.message)
        return res.status(503).json({ error: 'We could not send a verification email right now. Please try again later.' })
      }
    }
    return res.status(202).json({ message: genericRegistrationMessage })
  }

  const domain = email.slice(email.lastIndexOf('@') + 1)
  if (!isPersonalEmailDomain(domain) && hasVerifiedSelfSignupDomain(domain)) {
    return res.status(202).json({ message: genericRegistrationMessage })
  }

  const passwordHash = await hashPassword(password)
  let createdUserId
  try {
    createdUserId = db.transaction(() => {
      const companyResult = db.prepare(
        `INSERT INTO companies (name, plan_source, plan, source, status, trial_ends_at)
         VALUES (?, 'self_serve', 'trial', 'self_signup', 'trialing', NULL)`,
      ).run(companyName)
      const companyId = companyResult.lastInsertRowid
      const username = createSelfSignupUsername(email)
      const userResult = db.prepare(
        `INSERT INTO users (
          company_id, name, email, username, password_hash, role, active,
          approval_status, must_change_password, company_serial_verified, email_verified_at
        ) VALUES (?, ?, ?, ?, ?, 'admin', 1, 'approved', 0, 1, NULL)`,
      ).run(companyId, name, email, username, passwordHash)
      db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)')
        .run(companyId, 'company_name', companyName)
      return userResult.lastInsertRowid
    })()
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const emailNowExists = db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(email)
      if (emailNowExists) return res.status(202).json({ message: genericRegistrationMessage })
      return res.status(409).json({ error: 'A workspace could not be created with that company name. Try another name.' })
    }
    throw error
  }

  try {
    await issueEmailVerification({ userId: createdUserId, email })
  } catch (error) {
    console.error('Could not send TaskIT verification email:', error.message)
    return res.status(503).json({ error: 'We could not send a verification email right now. Please try again later.' })
  }
  return res.status(202).json({ message: genericRegistrationMessage })
})

app.post('/api/auth/verify-email', loginLimiter, async (req, res) => {
  const rawToken = String(req.body?.token || '').trim()
  if (!rawToken || rawToken.length > 256) {
    return res.status(400).json({ error: 'This verification link is invalid or expired.' })
  }
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
  const now = Date.now()
  const verifiedAt = new Date(now).toISOString()
  const trialEndsAt = new Date(now + SELF_SERVE_TRIAL_MS).toISOString()
  const result = db.transaction(() => {
    const verification = db.prepare(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, t.revoked_at,
        u.company_id, u.email, u.email_verified_at
       FROM email_verification_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`,
    ).get(tokenHash)
    if (!verification) return 'invalid'
    if (verification.email_verified_at) return 'verified'
    if (
      verification.used_at
      || verification.revoked_at
      || verification.expires_at <= now
    ) return 'invalid'
    const domain = verification.email.slice(verification.email.lastIndexOf('@') + 1)
    if (!isPersonalEmailDomain(domain) && hasVerifiedSelfSignupDomain(domain, verification.user_id)) {
      return 'invalid'
    }

    const workspace = db.prepare(
      'SELECT id FROM companies WHERE id = ? AND active = 1 AND source = ? AND plan = ? AND trial_ends_at IS NULL',
    ).get(verification.company_id, 'self_signup', 'trial')
    if (!workspace) return 'invalid'

    const consumed = db.prepare(
      'UPDATE email_verification_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL',
    ).run(now, verification.id)
    if (!consumed.changes) throw new Error('Email verification token could not be consumed.')
    const trialStarted = db.prepare(
      `UPDATE companies
       SET trial_ends_at = ?
       WHERE id = ? AND active = 1 AND source = 'self_signup' AND plan = 'trial' AND trial_ends_at IS NULL`,
    ).run(trialEndsAt, verification.company_id)
    if (!trialStarted.changes) throw new Error('The trial could not be started for this workspace.')
    const verifiedUser = db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL')
      .run(verifiedAt, verification.user_id)
    if (!verifiedUser.changes) throw new Error('The user email could not be verified.')
    return 'verified'
  })()

  if (result !== 'verified') {
    return res.status(400).json({ error: 'This verification link is invalid or expired.' })
  }
  res.json({ message: 'Email verified. Your 3-day free trial has started. You can now sign in.' })
})

app.post('/api/auth/google', loginLimiter, captchaGuard, async (req, res) => {
  if (!googleOAuth) return res.status(503).json({ error: 'Google sign-in is not configured.' })
  const credential = String(req.body?.credential || '')
  if (!credential || credential.length > 8192) return res.status(400).json({ error: 'A valid Google credential is required.' })

  try {
    const ticket = await googleOAuth.verifyIdToken({ idToken: credential, audience: googleClientId })
    const payload = ticket.getPayload()
    const googleSubject = String(payload?.sub || '')
    const googleEmail = sanitizeEmail(payload?.email)
    if (!googleSubject || !googleEmail || !payload?.email_verified) {
      return res.status(401).json({ error: 'Google did not provide a verified email address.' })
    }

    let user = db.prepare('SELECT u.*, c.serial_hash, c.active AS company_active FROM users u JOIN companies c ON c.id = u.company_id WHERE u.google_subject = ?').get(googleSubject)
    if (!user) {
      user = db.prepare('SELECT u.*, c.serial_hash, c.active AS company_active FROM users u JOIN companies c ON c.id = u.company_id WHERE u.email = ? COLLATE NOCASE').get(googleEmail)
      if (!user) return res.status(403).json({ error: 'No TaskIT account matches this Gmail address. Ask your administrator to create or link your account.' })
      db.prepare('UPDATE users SET google_subject = ?, google_email_verified = 1 WHERE id = ?').run(googleSubject, user.id)
    }

    if (!user.email_verified_at) {
      return res.status(401).json({ error: 'Email verification is required before sign-in.' })
    }
    if (!user.company_active) return res.status(403).json({ error: 'Your company workspace is unavailable.' })
    if (!user.active) return res.status(403).json({ error: 'Account has been deactivated.' })
    if (user.approval_status !== 'approved') return res.status(403).json({ error: 'Your account is not approved.' })

    if (user.role !== 'superuser' && !user.company_serial_verified) {
      const companySerial = sanitizeString(req.body?.companySerial, 100)
      if (!companySerial) return res.json({ requiresCompanySerial: true })
      const submittedSerialHash = crypto.createHash('sha256').update(companySerial).digest()
      const storedSerialHash = Buffer.from(user.serial_hash || '', 'hex')
      if (!user.serial_hash || storedSerialHash.length !== submittedSerialHash.length || !crypto.timingSafeEqual(storedSerialHash, submittedSerialHash)) {
        return res.status(401).json({ error: 'Company serial is not valid.' })
      }
      db.prepare('UPDATE users SET company_serial_verified = 1 WHERE id = ? AND company_id = ?').run(user.id, user.company_id)
      user.company_serial_verified = 1
    }

    const token = createSession(user.id, req)
    setSessionCookie(res, token)
    logAudit({ actorUserId: user.id, action: 'auth.google_login', targetType: 'user', targetId: user.id, ipAddress: req.ip })
    res.json({ user: sanitizeUser(user), settings: getSettingsMap(user.company_id) })
  } catch (error) {
    console.warn('Google credential verification failed:', error.message)
    return res.status(401).json({ error: 'Google sign-in could not be verified.' })
  }
})

app.post('/api/auth/register', loginLimiter, captchaGuard, async (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const email = sanitizeEmail(req.body?.email)
  const username = sanitizeUsername(req.body?.username) || usernameFromEmail(email)
  const password = String(req.body?.password || '')
  const companySerial = sanitizeString(req.body?.companySerial, 100)

  if (!name || !email || !username || password.length < 12 || password.length > 200 || !companySerial) {
    return res.status(400).json({ error: 'Valid name, email, password, and company serial are required.' })
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'That email or username is already in use.' })
  }

  const submittedSerialHash = crypto.createHash('sha256').update(companySerial).digest()
  const company = db.prepare('SELECT id, serial_hash FROM companies WHERE active = 1').all()
    .find((candidate) => {
      const stored = Buffer.from(candidate.serial_hash || '', 'hex')
      return stored.length === submittedSerialHash.length && crypto.timingSafeEqual(stored, submittedSerialHash)
    })
  if (!company) return res.status(400).json({ error: 'Company serial is not valid.' })

  const workspace = expireWorkspaceIfNeeded(getCompany(company.id))
  const entitlements = getEntitlements(workspace)
  if (!entitlements.writable) {
    return res.status(402).json({
      error: 'Your workspace plan has expired. Upgrade to restore write access.',
      code: 'WORKSPACE_EXPIRED',
    })
  }
  if (entitlements.limits.maxWorkers !== null && entitlements.limits.maxWorkers !== undefined) {
    const workerCount = db.prepare(
      "SELECT COUNT(*) AS count FROM users WHERE company_id = ? AND role = 'worker'",
    ).get(company.id).count
    if (isLimitReached(entitlements, 'maxWorkers', workerCount)) {
      return res.status(402).json({
        error: 'Your workspace has reached the limit for this plan.',
        code: 'PLAN_LIMIT_REACHED',
        limit: 'maxWorkers',
      })
    }
  }

  let uniqueUsername = username
  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(uniqueUsername)) {
    let suffix = 2
    while (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(`${uniqueUsername}${suffix}`)) suffix += 1
    uniqueUsername = `${uniqueUsername}${suffix}`
  }

  try {
    const info = await createUser({
      name,
      email,
      username: uniqueUsername,
      password,
      role: 'worker',
      companyId: company.id,
      mustChangePassword: false,
    })
    db.prepare("UPDATE users SET active = 1, approval_status = 'pending', company_serial_verified = 1 WHERE id = ?")
      .run(info.lastInsertRowid)
    logAudit({ actorUserId: null, action: 'user.registration_requested', targetType: 'user', targetId: info.lastInsertRowid })
    res.status(201).json({
      message: 'Registration submitted. A company administrator must approve the account.',
      user: { id: info.lastInsertRowid, name, email, username: uniqueUsername, role: 'worker', approval_status: 'pending' },
    })
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'That email or username is already in use.' })
    }
    throw error
  }
})

app.post('/api/auth/login', loginLimiter, captchaGuard, async (req, res) => {
  const email = sanitizeEmail(req.body?.email)
  const username = sanitizeUsername(req.body?.username) || usernameFromEmail(email)
  const password = String(req.body?.password || '')
  const totpCode = sanitizeString(req.body?.totpCode, 10)

  if ((!username && !email) || !password || password.length > 200) {
    return res.status(400).json({ error: 'Enter a valid username and password.' })
  }

  const user = db.prepare(
    'SELECT u.*, c.serial_hash, c.active AS company_active FROM users u JOIN companies c ON c.id = u.company_id WHERE u.username = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE',
  ).get(username || '', email || '')
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' })
  }
  if (!user.email_verified_at) {
    return res.status(401).json({ error: 'Invalid username or password.' })
  }
  if (!user.company_active) return res.status(403).json({ error: 'Your company workspace is unavailable.' })
  if (user.approval_status === 'pending') {
    return res.status(403).json({ error: 'Your account is waiting for approval from a company admin.' })
  }
  if (user.approval_status === 'rejected') {
    return res.status(403).json({ error: 'Your registration was not approved. Contact your company admin.' })
  }
  if (!user.active) {
    return res.status(403).json({ error: 'Account has been deactivated.' })
  }
  if (user.role !== 'superuser' && !user.company_serial_verified) {
    const companySerial = sanitizeString(req.body?.companySerial, 100)
    if (!companySerial) return res.json({ requiresCompanySerial: true })
    const submittedSerialHash = crypto.createHash('sha256').update(companySerial).digest()
    const storedSerialHash = Buffer.from(user.serial_hash || '', 'hex')
    if (
      !user.serial_hash
      || storedSerialHash.length !== submittedSerialHash.length
      || !crypto.timingSafeEqual(storedSerialHash, submittedSerialHash)
    ) {
      return res.status(401).json({ error: 'Company serial is not valid.' })
    }
    db.prepare('UPDATE users SET company_serial_verified = 1 WHERE id = ? AND company_id = ?')
      .run(user.id, user.company_id)
    user.company_serial_verified = 1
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
  res.json({ user: sanitizeUser(user), settings: getSettingsMap(user.company_id) })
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

app.post('/api/auth/password-reset-request', loginLimiter, captchaGuard, (req, res) => {
  const email = sanitizeEmail(req.body?.email)
  const username = sanitizeUsername(req.body?.username) || usernameFromEmail(email)
  const user = email
    ? db.prepare('SELECT id, role, active, approval_status, company_id FROM users WHERE email = ? COLLATE NOCASE').get(email)
    : username
      ? db.prepare('SELECT id, role, active, approval_status, company_id FROM users WHERE username = ? COLLATE NOCASE').get(username)
      : null
  if (user && user.active && user.approval_status === 'approved' && user.role !== 'superuser') {
    db.prepare("INSERT OR IGNORE INTO password_reset_requests (company_id, user_id) VALUES (?, ?)").run(user.company_id, user.id)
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
    settings: getSettingsMap(req.user.company_id),
    superuserReauthRequired: req.user.role === 'superuser' && !req.superuserVerified,
  })
})

app.get('/api/workspace/entitlements', requireAuth, (req, res) => {
  const {
    id,
    name,
    plan,
    source,
    trial_ends_at: trialEndsAt,
    subscription_period: subscriptionPeriod,
    current_period_ends_at: currentPeriodEndsAt,
    subscription_status: subscriptionStatus,
  } = req.workspace
  res.json({
    workspace: {
      id,
      name,
      plan,
      source,
      trialEndsAt,
      subscriptionPeriod,
      currentPeriodEndsAt,
      subscriptionStatus,
    },
    entitlements: req.entitlements,
  })
})

app.post('/api/auth/reset-password', loginLimiter, captchaGuard, async (req, res) => {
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
  const issuer = encodeURIComponent(getSettingsMap(req.user.company_id).company_name || 'TaskIT')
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
    const rows = db.prepare("SELECT id, name, email, role, skills FROM users WHERE company_id = ? AND active = 1 ORDER BY name ASC").all(req.user.company_id)
    return res.json({ users: rows.map(sanitizeUser) })
  }
  const rows = db.prepare('SELECT * FROM users WHERE company_id = ? ORDER BY name ASC').all(req.user.company_id)
  res.json({ users: rows.map(sanitizeUser) })
})

app.post('/api/users', requireAuth, requireRole('superuser', 'admin'), requireWorkerCapacity, async (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const username = sanitizeUsername(req.body?.username) || usernameFromEmail(req.body?.email)
  const email = sanitizeEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const role = ['admin', 'worker', 'superuser'].includes(req.body?.role) ? req.body.role : 'worker'
  const skills = Array.isArray(req.body?.skills) ? req.body.skills.map((s) => sanitizeString(s, 50)).filter(Boolean) : []
  const hourlyRate = sanitizeNumber(req.body?.hourly_rate, 0, 0, 10000)

  if (!name || !username || !email || !password || password.length < 12) {
    return res.status(400).json({ error: 'Valid name, username, email, and 12+ character password are required.' })
  }
  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
    return res.status(409).json({ error: 'That username is already in use.' })
  }
  if (req.user.role === 'superuser' && role !== 'admin') {
    return res.status(403).json({ error: 'Superusers can create admin accounts only.' })
  }
  if (req.user.role === 'admin' && role !== 'worker') {
    return res.status(403).json({ error: 'Company admins can create worker accounts only.' })
  }
  try {
    const info = await createUser({
      name,
      email,
      username,
      password,
      role,
      createdBy: req.user.id,
      companyId: req.user.company_id,
    })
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
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'User could not be created. Username or email may already be in use.' })
    }
    throw error
  }
})

app.post('/api/company/serial', requireAuth, requireRole('superuser'), (req, res) => {
  const serial = crypto.randomBytes(24).toString('base64url')
  const serialHash = crypto.createHash('sha256').update(serial).digest('hex')
  const result = db.prepare('UPDATE companies SET serial_hash = ? WHERE id = ? AND active = 1')
    .run(serialHash, req.user.company_id)
  if (!result.changes) return res.status(404).json({ error: 'Your company workspace is unavailable.' })
  logAudit({
    actorUserId: req.user.id,
    action: 'company.registration_serial_rotated',
    targetType: 'company',
    targetId: req.user.company_id,
  })
  res.status(201).json({ serial })
})

app.get('/api/admin/companies', requireAuth, requireRole('superuser'), (_req, res) => {
  const companies = db.prepare(
    `SELECT c.id, c.name, c.active, c.created_at,
      (SELECT COUNT(*) FROM users u WHERE u.company_id = c.id) AS user_count,
      (SELECT COUNT(*) FROM users u WHERE u.company_id = c.id AND u.role = 'admin') AS admin_count
     FROM companies c ORDER BY c.id ASC`,
  ).all()
  res.json({ companies })
})

app.post('/api/admin/companies', requireAuth, requireRole('superuser'), async (req, res) => {
  const companyName = sanitizeString(req.body?.companyName, 100)
  const adminName = sanitizeString(req.body?.adminName, 100)
  const adminEmail = sanitizeEmail(req.body?.adminEmail)
  let adminUsername = sanitizeUsername(req.body?.adminUsername) || usernameFromEmail(adminEmail)
  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(adminUsername)) {
    let suffix = 2
    while (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(`${adminUsername}${suffix}`)) suffix += 1
    adminUsername = `${adminUsername}${suffix}`
  }
  if (!companyName || companyName.length < 2 || !adminName || adminName.length < 2 || !adminEmail || !adminUsername) {
    return res.status(400).json({ error: 'Company name, administrator name, valid username, and email are required.' })
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ? OR username = ? COLLATE NOCASE').get(adminEmail, adminUsername)) {
    return res.status(409).json({ error: 'That email or username is already in use.' })
  }

  const serial = crypto.randomBytes(24).toString('base64url')
  const serialHash = crypto.createHash('sha256').update(serial).digest('hex')
  const temporaryPassword = crypto.randomBytes(18).toString('base64url')
  const passwordHash = await hashPassword(temporaryPassword)
  try {
    const createCompany = db.transaction(() => {
      const companyResult = db.prepare(
        'INSERT INTO companies (name, serial_hash, created_by) VALUES (?, ?, ?)',
      ).run(companyName, serialHash, req.user.id)
      const companyId = companyResult.lastInsertRowid
      const adminResult = db.prepare(
        `INSERT INTO users (
          company_id, name, email, username, password_hash, role, active, approval_status,
          must_change_password, created_by, company_serial_verified
        ) VALUES (?, ?, ?, ?, ?, 'admin', 1, 'approved', 1, ?, 1)`,
      ).run(companyId, adminName, adminEmail, adminUsername, passwordHash, req.user.id)
      db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)')
        .run(companyId, 'company_name', companyName)
      return { companyId, adminId: adminResult.lastInsertRowid }
    })
    const { companyId, adminId } = createCompany()
    logAudit({
      actorUserId: req.user.id,
      action: 'company.created',
      targetType: 'company',
      targetId: companyId,
      details: { companyName, adminEmail },
    })
    res.status(201).json({
      company: { id: companyId, name: companyName },
      admin: { id: adminId, name: adminName, username: adminUsername, email: adminEmail },
      serial,
      temporaryPassword,
    })
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A company with this name or an account with this email already exists.' })
    }
    throw error
  }
})

app.post('/api/admin/companies/:id/serial', requireAuth, requireRole('superuser'), (req, res) => {
  const companyId = Number(req.params.id)
  if (!Number.isSafeInteger(companyId) || companyId < 1) {
    return res.status(400).json({ error: 'A valid company id is required.' })
  }
  const serial = crypto.randomBytes(24).toString('base64url')
  const serialHash = crypto.createHash('sha256').update(serial).digest('hex')
  const result = db.prepare('UPDATE companies SET serial_hash = ? WHERE id = ?')
    .run(serialHash, companyId)
  if (!result.changes) return res.status(404).json({ error: 'Company not found.' })
  logAudit({
    actorUserId: req.user.id,
    action: 'company.registration_serial_rotated',
    targetType: 'company',
    targetId: companyId,
  })
  res.status(201).json({ serial })
})

app.get('/api/admin/worker-requests', requireAuth, requireRole('admin'), (req, res) => {
  const rows = db.prepare(
    "SELECT * FROM users WHERE company_id = ? AND role = 'worker' AND approval_status = 'pending' ORDER BY created_at ASC",
  ).all(req.user.company_id)
  res.json({ requests: rows.map(sanitizeUser) })
})

app.post('/api/admin/worker-requests/:id/approve', requireAuth, requireRole('admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const result = db.prepare(
    "UPDATE users SET active = 1, approval_status = 'approved' WHERE id = ? AND company_id = ? AND role = 'worker' AND approval_status = 'pending'",
  ).run(targetId, req.user.company_id)
  if (!result.changes) return res.status(404).json({ error: 'Pending worker request not found.' })
  logAudit({ actorUserId: req.user.id, action: 'user.registration_approved', targetType: 'user', targetId })
  res.json({ ok: true })
})

app.post('/api/admin/worker-requests/:id/reject', requireAuth, requireRole('admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const result = db.prepare(
    "UPDATE users SET active = 0, approval_status = 'rejected' WHERE id = ? AND company_id = ? AND role = 'worker' AND approval_status = 'pending'",
  ).run(targetId, req.user.company_id)
  if (!result.changes) return res.status(404).json({ error: 'Pending worker request not found.' })
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId)
  logAudit({ actorUserId: req.user.id, action: 'user.registration_rejected', targetType: 'user', targetId })
  res.json({ ok: true })
})

app.get('/api/admin/password-reset-requests', requireAuth, requireRole('admin'), (req, res) => {
  const requests = db.prepare(
    `SELECT r.id, r.user_id, r.created_at, u.name, u.email, u.role
     FROM password_reset_requests r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'pending' AND r.company_id = ? ORDER BY r.created_at ASC`,
  ).all(req.user.company_id)
  res.json({ requests })
})

app.post('/api/users/:id/reset-password', requireAuth, requireRole('superuser', 'admin'), async (req, res) => {
  const targetId = Number(req.params.id)
  const target = db.prepare('SELECT role, active, approval_status FROM users WHERE id = ? AND company_id = ?').get(targetId, req.user.company_id)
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
     WHERE r.id = ? AND r.status = 'pending' AND r.company_id = ?`,
  ).get(requestId, req.user.company_id)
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
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(targetId, req.user.company_id)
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
     WHERE id = ? AND company_id = ?`,
  ).run(
    validRole,
    active === undefined ? null : (active ? 1 : 0),
    skills === undefined ? null : JSON.stringify(Array.isArray(skills) ? skills.map((s) => sanitizeString(s, 50)) : []),
    hourly_rate === undefined ? null : sanitizeNumber(hourly_rate, 0, 0, 10000),
    can_view_billing === undefined ? null : (can_view_billing ? 1 : 0),
    can_delete_records === undefined ? null : (can_delete_records ? 1 : 0),
    targetId,
    req.user.company_id,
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
  res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(targetId, req.user.company_id)) })
})

app.post('/api/users/:id/reset-token', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const targetId = Number(req.params.id)
  const target = db.prepare('SELECT role FROM users WHERE id = ? AND company_id = ?').get(targetId, req.user.company_id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  if (target.role === 'superuser' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Cannot reset token for a superuser.' })
  }
  const token = crypto.randomBytes(16).toString('hex')
  db.prepare('UPDATE users SET reset_token_hash = ?, reset_token_expires = ? WHERE id = ? AND company_id = ?')
    .run(hashToken(token), Date.now() + 24 * 60 * 60 * 1000, targetId, req.user.company_id)
  logAudit({ actorUserId: req.user.id, action: 'user.reset_token_generated', targetType: 'user', targetId })
  res.json({ resetToken: token })
})

app.get('/api/users/:id/availability', requireAuth, (req, res) => {
  const targetId = Number(req.params.id)
  if (req.user.role === 'worker' && req.user.id !== targetId) {
    return res.status(403).json({ error: 'Access denied.' })
  }
  const rows = db.prepare('SELECT * FROM worker_availability WHERE user_id = ? AND company_id = ?').all(targetId, req.user.company_id)
  res.json({ availability: rows })
})

app.put('/api/users/:id/availability', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const userId = Number(req.params.id)
  if (!tenantRecordExists('users', userId, req.user.company_id)) {
    return res.status(404).json({ error: 'User not found in this company.' })
  }
  const { entries = [] } = req.body || {}
  db.prepare('DELETE FROM worker_availability WHERE user_id = ? AND company_id = ?').run(userId, req.user.company_id)
  const insert = db.prepare(
    `INSERT INTO worker_availability (
      company_id, user_id, day_of_week, start_time, end_time, is_off, pto_date, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  for (const e of entries) {
    insert.run(
      req.user.company_id,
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
  const workers = db.prepare("SELECT id, name, skills FROM users WHERE company_id = ? AND active = 1 AND role IN ('worker', 'admin')").all(req.user.company_id)
  const tasks = db.prepare("SELECT id, assigned_to, date, scheduled_start, scheduled_end, estimated_minutes, status FROM tasks WHERE company_id = ? AND status NOT IN ('Finished', 'Cancelled')").all(req.user.company_id)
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
  const checklists = db.prepare('SELECT * FROM task_checklists WHERE task_id = ? AND company_id = ? ORDER BY sort_order ASC, id ASC').all(task.id, task.company_id)
  const timeLogs = db.prepare(
    `SELECT tl.*, u.name AS user_name FROM task_time_logs tl LEFT JOIN users u ON u.id = tl.user_id AND u.company_id = tl.company_id WHERE tl.task_id = ? AND tl.company_id = ? ORDER BY tl.id DESC`,
  ).all(task.id, task.company_id)
  const photos = db.prepare('SELECT * FROM task_photos WHERE task_id = ? AND company_id = ? ORDER BY id DESC').all(task.id, task.company_id)
  const parts = db.prepare('SELECT * FROM task_parts WHERE task_id = ? AND company_id = ? ORDER BY id DESC').all(task.id, task.company_id)
  const assignee = task.assigned_to
    ? db.prepare('SELECT id, name, email FROM users WHERE id = ? AND company_id = ?').get(task.assigned_to, task.company_id)
    : null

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

const requireTaskAccess = (req, res, next) => {
  const task = db.prepare('SELECT assigned_to FROM tasks WHERE id = ? AND company_id = ?')
    .get(Number(req.params.id), req.user.company_id)
  if (!task) return res.status(404).json({ error: 'Task not found.' })
  if (req.user.role === 'worker' && task.assigned_to && task.assigned_to !== req.user.id) {
    return res.status(403).json({ error: 'Access denied: not assigned to this job.' })
  }
  next()
}

// Row-Level Security: Workers only retrieve their own assigned tasks or unassigned pool
app.get('/api/tasks', requireAuth, (req, res) => {
  let rows
  if (req.user.role === 'worker') {
    rows = db.prepare(
      "SELECT * FROM tasks WHERE company_id = ? AND (assigned_to = ? OR assigned_to IS NULL) ORDER BY date DESC, id DESC",
    ).all(req.user.company_id, req.user.id)
  } else {
    rows = db.prepare('SELECT * FROM tasks WHERE company_id = ? ORDER BY date DESC, id DESC').all(req.user.company_id)
  }

  const isRestrictedWorker = req.user.role === 'worker' && !req.user.can_view_billing

  const tasks = rows.map((t) => {
    const checklistCount = db.prepare('SELECT COUNT(*) AS total, SUM(completed) AS done FROM task_checklists WHERE task_id = ? AND company_id = ?').get(t.id, req.user.company_id)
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
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(taskId, req.user.company_id)
  if (!task) return res.status(404).json({ error: 'Task not found.' })

  // RLS check for workers
  if (req.user.role === 'worker' && task.assigned_to && task.assigned_to !== req.user.id) {
    return res.status(403).json({ error: 'Access denied: not assigned to this job.' })
  }
  res.json({ task: enrichTask(task, req.user) })
})

app.post('/api/tasks', requireAuth, (req, res) => {
  const b = req.body || {}
  if (b.assigned_to && !tenantRecordExists('users', Number(b.assigned_to), req.user.company_id)) {
    return res.status(404).json({ error: 'Assignee not found in this company.' })
  }
  const customer = sanitizeString(b.customer, 150)
  const location = sanitizeString(b.location, 250)
  const date = sanitizeString(b.date, 12)

  if (!date || !customer || !location) {
    return res.status(400).json({ error: 'Valid date, customer, and location are required.' })
  }

  const status = TASK_STATUSES.includes(b.status) ? b.status : 'In Action'
  const priority = TASK_PRIORITIES.includes(b.priority) ? b.priority : 'Normal'
  const portalToken = crypto.randomBytes(16).toString('hex')
  const feedbackToken = crypto.randomBytes(16).toString('hex')
  const fee = sanitizeNumber(b.fee, 0, 0, 1000000)
  const taxRate = sanitizeNumber(b.tax_rate, 0, 0, 100)
  for (const [table, value, label] of [
    ['customers', b.customer_id, 'Customer'],
    ['customer_sites', b.site_id, 'Site'],
    ['assets', b.asset_id, 'Asset'],
    ['users', b.assigned_to, 'Assignee'],
    ['tasks', b.prerequisite_task_id, 'Prerequisite task'],
  ]) {
    if (value !== undefined && value !== null && value !== '' && !tenantRecordExists(table, Number(value), req.user.company_id)) {
      return res.status(404).json({ error: `${label} not found in this company.` })
    }
  }

  const info = db.prepare(
    `INSERT INTO tasks (
      company_id, date, scheduled_start, scheduled_end, sla_due_at, customer, customer_id, site_id, asset_id,
      location, lat, lng, fee, status, priority, assigned_to, prerequisite_task_id,
      recurrence_rule, estimated_minutes, required_skills, internal_notes, customer_notes,
      portal_token, feedback_token, tax_rate, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    req.user.company_id,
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
    const ins = db.prepare('INSERT INTO task_checklists (company_id, task_id, title, sort_order) VALUES (?, ?, ?, ?)')
    b.checklist.forEach((item, idx) => {
      const title = sanitizeString(typeof item === 'string' ? item : item?.title, 200)
      if (title) ins.run(req.user.company_id, taskId, title, idx)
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
  const created = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(taskId, req.user.company_id)
  res.status(201).json({ task: enrichTask(created, req.user) })
})

app.patch('/api/tasks/:id', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id)
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(taskId, req.user.company_id)
  if (!existing) return res.status(404).json({ error: 'Task not found.' })

  // RLS: Workers cannot modify tasks assigned to someone else
  if (req.user.role === 'worker' && existing.assigned_to && existing.assigned_to !== req.user.id) {
    return res.status(403).json({ error: 'Access denied: cannot update another technician\'s task.' })
  }

  const b = req.body || {}
  if (b.assigned_to && !tenantRecordExists('users', Number(b.assigned_to), req.user.company_id)) {
    return res.status(404).json({ error: 'Assignee not found in this company.' })
  }

  // Dependency check (#7)
  if (b.status === 'Finished' && existing.prerequisite_task_id) {
    const prereq = db.prepare('SELECT status FROM tasks WHERE id = ? AND company_id = ?').get(existing.prerequisite_task_id, req.user.company_id)
    if (prereq && prereq.status !== 'Finished') {
      return res.status(400).json({ error: `Prerequisite task #${existing.prerequisite_task_id} must be Finished first.` })
    }
  }

  // Checklist completion gate (#3)
  if (b.status === 'Finished') {
    const incomplete = db.prepare('SELECT COUNT(*) AS cnt FROM task_checklists WHERE task_id = ? AND company_id = ? AND completed = 0').get(taskId, req.user.company_id)
    if (incomplete?.cnt > 0) {
      return res.status(400).json({ error: 'All SOP checklist items must be ticked off before finishing this task.' })
    }
  }

  const nextStatus = b.status && TASK_STATUSES.includes(b.status) ? b.status : existing.status
  const nextPriority = b.priority && TASK_PRIORITIES.includes(b.priority) ? b.priority : existing.priority
  const nextPayment = b.payment_state && PAYMENT_STATES.includes(b.payment_state) ? b.payment_state : existing.payment_state
  const completedAt = nextStatus === 'Finished' && existing.status !== 'Finished' ? new Date().toISOString() : existing.completed_at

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
     WHERE id = ? AND company_id = ?`,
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
    req.user.company_id,
  )

  // Recurring task generation (#4)
  if (nextStatus === 'Finished' && existing.status !== 'Finished' && existing.recurrence_rule !== 'none') {
    const d = new Date(existing.date)
    if (existing.recurrence_rule === 'daily') d.setDate(d.getDate() + 1)
    if (existing.recurrence_rule === 'weekly') d.setDate(d.getDate() + 7)
    if (existing.recurrence_rule === 'monthly') d.setMonth(d.getMonth() + 1)
    const nextDate = d.toISOString().slice(0, 10)
    db.prepare(
      `INSERT INTO tasks (company_id, date, customer, customer_id, site_id, asset_id, location, fee, status, priority, assigned_to, recurrence_rule, recurrence_parent_id, estimated_minutes, required_skills, portal_token, feedback_token, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'In Action', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      req.user.company_id, nextDate, existing.customer, existing.customer_id, existing.site_id, existing.asset_id,
      existing.location, existing.fee, existing.priority, existing.assigned_to,
      existing.recurrence_rule, existing.id, existing.estimated_minutes, existing.required_skills,
      crypto.randomBytes(16).toString('hex'), crypto.randomBytes(16).toString('hex'), req.user.id,
    )
  }

  const updated = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(taskId, req.user.company_id)
  if (b.status && b.status !== existing.status) {
    const cust = existing.customer_id ? db.prepare('SELECT email FROM customers WHERE id = ? AND company_id = ?').get(existing.customer_id, req.user.company_id) : null
    const event = nextStatus === 'Finished' ? 'task.completed' : `task.${nextStatus.toLowerCase().replace(/\s+/g, '_')}`
    await sendCustomerNotification({ task: updated, event, recipientEmail: cust?.email || '' })
  }

  logAudit({ actorUserId: req.user.id, action: 'task.updated', targetType: 'task', targetId: taskId, details: { nextStatus, nextPriority } })
  res.json({ task: enrichTask(updated, req.user) })
})

app.delete('/api/tasks/:id', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  if (!req.user.can_delete_records && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Your account does not have delete permissions.' })
  }
  const taskId = Number(req.params.id)
  db.prepare('DELETE FROM tasks WHERE id = ? AND company_id = ?').run(taskId, req.user.company_id)
  logAudit({ actorUserId: req.user.id, action: 'task.deleted', targetType: 'task', targetId: taskId })
  res.json({ ok: true })
})

// Checklists (#3)
app.post('/api/tasks/:id/checklists', requireAuth, requireTaskAccess, (req, res) => {
  const taskId = Number(req.params.id)
  if (!tenantRecordExists('tasks', taskId, req.user.company_id)) {
    return res.status(404).json({ error: 'Task not found.' })
  }
  const title = sanitizeString(req.body?.title, 200)
  if (!title) return res.status(400).json({ error: 'Checklist title required.' })
  const info = db.prepare('INSERT INTO task_checklists (company_id, task_id, title) VALUES (?, ?, ?)').run(req.user.company_id, taskId, title)
  res.status(201).json({ item: db.prepare('SELECT * FROM task_checklists WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.patch('/api/tasks/:id/checklists/:itemId', requireAuth, requireTaskAccess, (req, res) => {
  const { completed } = req.body || {}
  db.prepare('UPDATE task_checklists SET completed = ?, completed_by = ?, completed_at = ? WHERE id = ? AND task_id = ? AND company_id = ?')
    .run(completed ? 1 : 0, req.user.id, completed ? new Date().toISOString() : '', Number(req.params.itemId), Number(req.params.id), req.user.company_id)
  res.json({ ok: true })
})

// Time Tracking (#8)
app.post('/api/tasks/:id/clock-in', requireAuth, requireTaskAccess, (req, res) => {
  const taskId = Number(req.params.id)
  if (!tenantRecordExists('tasks', taskId, req.user.company_id)) {
    return res.status(404).json({ error: 'Task not found.' })
  }
  const open = db.prepare("SELECT id FROM task_time_logs WHERE task_id = ? AND user_id = ? AND company_id = ? AND ended_at = ''").get(taskId, req.user.id, req.user.company_id)
  if (open) return res.status(400).json({ error: 'Already clocked in on this task.' })
  const info = db.prepare('INSERT INTO task_time_logs (company_id, task_id, user_id, started_at) VALUES (?, ?, ?, ?)')
    .run(req.user.company_id, taskId, req.user.id, new Date().toISOString())
  res.status(201).json({ log: db.prepare('SELECT * FROM task_time_logs WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.post('/api/tasks/:id/clock-out', requireAuth, requireTaskAccess, (req, res) => {
  const taskId = Number(req.params.id)
  const open = db.prepare("SELECT * FROM task_time_logs WHERE task_id = ? AND user_id = ? AND company_id = ? AND ended_at = ''").get(taskId, req.user.id, req.user.company_id)
  if (!open) return res.status(400).json({ error: 'No active timer found.' })
  const endedAt = new Date().toISOString()
  const durationSeconds = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(open.started_at)) / 1000))
  db.prepare('UPDATE task_time_logs SET ended_at = ?, duration_seconds = ? WHERE id = ? AND company_id = ?')
    .run(endedAt, durationSeconds, open.id, req.user.company_id)
  res.json({ ok: true, duration_seconds: durationSeconds })
})

// Photos & Receipts (#9, #30)
app.post('/api/tasks/:id/photos', requireAuth, requireTaskAccess, (req, res) => {
  const kind = ['before', 'after', 'receipt'].includes(req.body?.kind) ? req.body.kind : 'after'
  const dataUrl = sanitizeDataUrl(req.body?.data_url)
  const caption = sanitizeString(req.body?.caption, 200)
  const amount = sanitizeNumber(req.body?.amount, 0, 0, 100000)

  if (!dataUrl) return res.status(400).json({ error: 'Valid image file required.' })
  const taskId = Number(req.params.id)
  if (!tenantRecordExists('tasks', taskId, req.user.company_id)) {
    return res.status(404).json({ error: 'Task not found.' })
  }
  const info = db.prepare('INSERT INTO task_photos (company_id, task_id, user_id, kind, data_url, caption, amount) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.company_id, taskId, req.user.id, kind, dataUrl, caption, amount)
  res.status(201).json({ photo: db.prepare('SELECT * FROM task_photos WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

// Parts used (#26)
app.post('/api/tasks/:id/parts', requireAuth, requireTaskAccess, (req, res) => {
  const taskId = Number(req.params.id)
  const itemName = sanitizeString(req.body?.item_name, 100)
  const quantity = sanitizeNumber(req.body?.quantity, 1, 1, 10000)
  const unitPrice = sanitizeNumber(req.body?.unit_price, 0, 0, 100000)
  const inventoryItemId = req.body?.inventory_item_id ? Number(req.body.inventory_item_id) : null

  if (!itemName) return res.status(400).json({ error: 'Valid item name required.' })
  if (!tenantRecordExists('tasks', taskId, req.user.company_id)) {
    return res.status(404).json({ error: 'Task not found.' })
  }
  if (inventoryItemId && !tenantRecordExists('inventory_items', inventoryItemId, req.user.company_id)) {
    return res.status(404).json({ error: 'Equipment item not found in this company.' })
  }
  const info = db.prepare(
    'INSERT INTO task_parts (company_id, task_id, inventory_item_id, item_name, quantity, unit_price, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(req.user.company_id, taskId, inventoryItemId, itemName, quantity, unitPrice, req.user.id)
  if (inventoryItemId) {
    db.prepare('UPDATE inventory_items SET quantity = MAX(0, quantity - ?) WHERE id = ? AND company_id = ?')
      .run(quantity, inventoryItemId, req.user.company_id)
  }
  res.status(201).json({ part: db.prepare('SELECT * FROM task_parts WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

// Digital Signature (#15)
app.post('/api/tasks/:id/signature', requireAuth, requireTaskAccess, (req, res) => {
  const signatureData = sanitizeDataUrl(req.body?.signature_data)
  const signedBy = sanitizeString(req.body?.signed_by, 100)
  if (!signatureData || !signedBy) return res.status(400).json({ error: 'Valid signature image and signer name required.' })
  db.prepare('UPDATE tasks SET signature_data = ?, signed_by = ?, signed_at = ? WHERE id = ? AND company_id = ?')
    .run(signatureData, signedBy, new Date().toISOString(), Number(req.params.id), req.user.company_id)
  res.json({ ok: true })
})

// GPS Check-in (#22)
app.post('/api/tasks/:id/checkin', requireAuth, requireTaskAccess, (req, res) => {
  const lat = sanitizeNumber(req.body?.lat, 0, -90, 90)
  const lng = sanitizeNumber(req.body?.lng, 0, -180, 180)
  db.prepare('UPDATE tasks SET gps_checkin_lat = ?, gps_checkin_lng = ?, gps_checkin_at = ? WHERE id = ? AND company_id = ?')
    .run(lat, lng, new Date().toISOString(), Number(req.params.id), req.user.company_id)
  res.json({ ok: true })
})

// Printable Branded Invoice / Work Order (#28, #41) - Fully HTML escaped against XSS
app.get('/api/tasks/:id/invoice', requireAuth, requireTaskAccess, (req, res) => {
  const task = enrichTask(db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(Number(req.params.id), req.user.company_id), req.user)
  if (!task) return res.status(404).send('Not found')
  const settings = getSettingsMap(req.user.company_id)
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
  res.json({ templates: db.prepare('SELECT * FROM task_templates WHERE company_id = ? ORDER BY name ASC').all(req.user.company_id) })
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
    'INSERT INTO task_templates (company_id, name, description, priority, estimated_minutes, checklist, default_fee, required_skills) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(req.user.company_id, name, description, priority, estimatedMinutes, JSON.stringify(checklist), defaultFee, JSON.stringify(requiredSkills))
  res.status(201).json({ template: db.prepare('SELECT * FROM task_templates WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.delete('/api/templates/:id', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  db.prepare('DELETE FROM task_templates WHERE id = ? AND company_id = ?').run(Number(req.params.id), req.user.company_id)
  res.json({ ok: true })
})

// --- CRM & CLIENT PORTAL (#11 - #14, #17, #18) ---
app.get('/api/customers', requireAuth, (req, res) => {
  const customers = db.prepare('SELECT * FROM customers WHERE company_id = ? ORDER BY name ASC').all(req.user.company_id)
  const sites = db.prepare('SELECT * FROM customer_sites WHERE company_id = ?').all(req.user.company_id)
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
  const info = db.prepare('INSERT INTO customers (company_id, name, email, phone, billing_address, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.company_id, name, email, phone, billingAddress, notes)
  res.status(201).json({ customer: db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.post('/api/customers/:id/sites', requireAuth, (req, res) => {
  const siteName = sanitizeString(req.body?.site_name, 100)
  const address = sanitizeString(req.body?.address, 250)
  const lat = req.body?.lat ? sanitizeNumber(req.body.lat, 0, -90, 90) : null
  const lng = req.body?.lng ? sanitizeNumber(req.body.lng, 0, -180, 180) : null
  const notes = sanitizeString(req.body?.notes, 500)

  if (!siteName || !address) return res.status(400).json({ error: 'Site name and address required.' })
  const customerId = Number(req.params.id)
  if (!tenantRecordExists('customers', customerId, req.user.company_id)) {
    return res.status(404).json({ error: 'Customer not found.' })
  }
  const info = db.prepare('INSERT INTO customer_sites (company_id, customer_id, site_name, address, lat, lng, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.company_id, customerId, siteName, address, lat, lng, notes)
  res.status(201).json({ site: db.prepare('SELECT * FROM customer_sites WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.get('/api/customers/:id/history', requireAuth, (req, res) => {
  const customerId = Number(req.params.id)
  if (!tenantRecordExists('customers', customerId, req.user.company_id)) {
    return res.status(404).json({ error: 'Customer not found.' })
  }
  const tasks = db.prepare('SELECT * FROM tasks WHERE customer_id = ? AND company_id = ? ORDER BY date DESC').all(customerId, req.user.company_id)
  const assets = db.prepare('SELECT * FROM assets WHERE customer_id = ? AND company_id = ?').all(customerId, req.user.company_id)
  res.json({ tasks, assets })
})

app.get('/api/assets', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT a.*, c.name AS customer_name FROM assets a LEFT JOIN customers c ON c.id = a.customer_id AND c.company_id = a.company_id WHERE a.company_id = ? ORDER BY a.id DESC').all(req.user.company_id)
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
  if (!tenantRecordExists('customers', customerId, req.user.company_id)) {
    return res.status(404).json({ error: 'Customer not found in this company.' })
  }
  if (siteId && !tenantRecordExists('customer_sites', siteId, req.user.company_id)) {
    return res.status(404).json({ error: 'Site not found in this company.' })
  }
  const info = db.prepare(
    'INSERT INTO assets (company_id, customer_id, site_id, name, serial_number, model, warranty_expires, maintenance_log) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(req.user.company_id, customerId, siteId, name, serialNumber, model, warrantyExpires, maintenanceLog)
  res.status(201).json({ asset: db.prepare('SELECT * FROM assets WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

// Public Read-only Client Portal & Feedback (#17, #18) with rate limiting
app.get('/api/portal/:token', publicPortalLimiter, (req, res) => {
  const token = sanitizeString(req.params.token, 64)
  const task = db.prepare('SELECT company_id, id, date, customer, location, status, priority, customer_notes, fee, payment_state, signed_by, signed_at, completed_at FROM tasks WHERE portal_token = ?')
    .get(token)
  if (!task) return res.status(404).json({ error: 'Portal link not found or expired.' })
  const companyName = getSettingsMap(task.company_id).company_name
  const publicTask = Object.fromEntries(Object.entries(task).filter(([key]) => key !== 'company_id'))
  res.json({ task: publicTask, company: companyName })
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
  res.json({ quotes: db.prepare('SELECT * FROM quotes WHERE company_id = ? ORDER BY id DESC').all(req.user.company_id) })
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
  if (customerId && !tenantRecordExists('customers', customerId, req.user.company_id)) {
    return res.status(404).json({ error: 'Customer not found in this company.' })
  }
  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0)
  const total = subtotal * (1 + taxRate / 100)
  const info = db.prepare(
    'INSERT INTO quotes (company_id, customer_id, title, items, subtotal, tax_rate, total, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(req.user.company_id, customerId, title, JSON.stringify(items), subtotal, taxRate, total, req.user.id)
  res.status(201).json({ quote: db.prepare('SELECT * FROM quotes WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.post('/api/quotes/:id/convert', requireAuth, (req, res) => {
  const quote = db.prepare('SELECT * FROM quotes WHERE id = ? AND company_id = ?').get(Number(req.params.id), req.user.company_id)
  if (!quote) return res.status(404).json({ error: 'Quote not found.' })
  const customer = quote.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(quote.customer_id, req.user.company_id) : null
  const info = db.prepare(
    `INSERT INTO tasks (company_id, date, customer, customer_id, location, fee, status, tax_rate, portal_token, feedback_token, created_by)
     VALUES (?, ?, ?, ?, ?, ?, 'In Action', ?, ?, ?, ?)`,
  ).run(
    req.user.company_id,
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
  db.prepare("UPDATE quotes SET status = 'Converted', task_id = ? WHERE id = ? AND company_id = ?").run(info.lastInsertRowid, quote.id, req.user.company_id)
  res.json({ taskId: info.lastInsertRowid })
})

app.get('/api/inventory', requireAuth, (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM inventory_items WHERE company_id = ? ORDER BY name ASC').all(req.user.company_id) })
})

app.post('/api/inventory', requireAuth, (req, res) => {
  const name = sanitizeString(req.body?.name, 100)
  const quantity = sanitizeNumber(req.body?.quantity, 0, 0, 100000)
  const unitCost = sanitizeNumber(req.body?.unit_cost, 0, 0, 100000)
  const purchasedBy = sanitizeString(req.body?.purchased_by, 100)

  if (!name) return res.status(400).json({ error: 'Item name required.' })
  const info = db.prepare(
    'INSERT INTO inventory_items (company_id, name, quantity, unit_cost, purchased_by) VALUES (?, ?, ?, ?, ?)',
  ).run(req.user.company_id, name, quantity, unitCost, purchasedBy)
  res.status(201).json({ item: db.prepare('SELECT * FROM inventory_items WHERE id = ? AND company_id = ?').get(info.lastInsertRowid, req.user.company_id) })
})

app.patch('/api/inventory/:id', requireAuth, (req, res) => {
  const quantity = req.body?.quantity !== undefined ? sanitizeNumber(req.body.quantity, 0, 0, 100000) : null
  const minStock = req.body?.min_stock !== undefined ? sanitizeNumber(req.body.min_stock, 0, 0, 10000) : null
  const unitCost = req.body?.unit_cost !== undefined ? sanitizeNumber(req.body.unit_cost, 0, 0, 100000) : null
  const purchasedBy = req.body?.purchased_by !== undefined ? sanitizeString(req.body.purchased_by, 100) : null

  const result = db.prepare('UPDATE inventory_items SET quantity = COALESCE(?, quantity), min_stock = COALESCE(?, min_stock), unit_cost = COALESCE(?, unit_cost), purchased_by = COALESCE(?, purchased_by) WHERE id = ? AND company_id = ?')
    .run(quantity, minStock, unitCost, purchasedBy, Number(req.params.id), req.user.company_id)
  if (!result.changes) return res.status(404).json({ error: 'Equipment item not found.' })
  res.json({ ok: true })
})

// --- ANALYTICS, EXPORTS, SEARCH, NOTIFICATIONS, AUDIT, SETTINGS, BACKUP ---
app.get('/api/analytics/dashboard', requireAuth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10)
  const monthPrefix = today.slice(0, 7)
  const openTasks = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE company_id = ? AND status NOT IN ('Finished', 'Cancelled')").get(req.user.company_id).c
  const overdueTasks = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE company_id = ? AND status NOT IN ('Finished', 'Cancelled') AND date < ?").get(req.user.company_id, today).c
  const todayCompletions = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE company_id = ? AND status = 'Finished' AND completed_at LIKE ?").get(req.user.company_id, `${today}%`).c

  const isRestrictedWorker = req.user.role === 'worker' && !req.user.can_view_billing
  const monthlyRevenue = isRestrictedWorker
    ? 0
    : (db.prepare("SELECT COALESCE(SUM(fee), 0) AS rev FROM tasks WHERE company_id = ? AND date LIKE ? AND payment_state = 'Paid'").get(req.user.company_id, `${monthPrefix}%`).rev)

  const lowStockCount = db.prepare('SELECT COUNT(*) AS c FROM inventory_items WHERE company_id = ? AND quantity <= min_stock').get(req.user.company_id).c

  const productivity = db.prepare(
    `SELECT u.id, u.name,
      COUNT(t.id) AS total_tasks,
      SUM(CASE WHEN t.status = 'Finished' THEN 1 ELSE 0 END) AS completed_tasks,
      COALESCE(SUM(t.estimated_minutes), 0) AS estimated_minutes
     FROM users u LEFT JOIN tasks t ON t.assigned_to = u.id AND t.company_id = u.company_id
     WHERE u.company_id = ? AND u.active = 1 GROUP BY u.id`,
  ).all(req.user.company_id)

  const assignmentParams = [req.user.company_id, today]
  let assignmentWorkerFilter = ''
  if (req.user.role === 'worker') {
    assignmentWorkerFilter = ' AND t.assigned_to = ?'
    assignmentParams.push(req.user.id)
  }
  const todayAssignments = db.prepare(
    `SELECT t.id, t.customer, t.location, t.fee, t.scheduled_start, t.scheduled_end, t.status,
      u.name AS assignee_name, u.role AS assignee_role
     FROM tasks t JOIN users u ON u.id = t.assigned_to AND u.company_id = t.company_id
     WHERE t.company_id = ? AND t.date = ? AND t.status != 'Cancelled'
       AND u.role IN ('worker', 'admin')${assignmentWorkerFilter}
     ORDER BY CASE WHEN t.scheduled_start = '' THEN 1 ELSE 0 END, t.scheduled_start, t.id`,
  ).all(...assignmentParams).map((assignment) => ({
    ...assignment,
    fee: isRestrictedWorker ? null : Number(assignment.fee || 0),
  }))

  res.json({
    kpis: { openTasks, overdueTasks, todayCompletions, monthlyRevenue, lowStockCount },
    productivity,
    todayAssignments,
  })
})

app.post('/api/analytics/page-view', requireAuth, (req, res) => {
  const pageName = sanitizeString(req.body?.page, 50)
  if (!TRACKED_PAGE_NAMES.has(pageName)) {
    return res.status(400).json({ error: 'Choose a valid TaskIT page to record.' })
  }
  db.prepare('INSERT INTO page_views (company_id, user_id, page_name) VALUES (?, ?, ?)')
    .run(req.user.company_id, req.user.id, pageName)
  res.status(201).json({ ok: true })
})

app.get('/api/reports', requireAuth, (req, res) => {
  const reports = req.user.role === 'worker'
    ? db.prepare(
      `SELECT r.*, u.name AS submitter_name FROM user_reports r
       JOIN users u ON u.id = r.submitted_by AND u.company_id = r.company_id
       WHERE r.company_id = ? AND r.submitted_by = ? ORDER BY r.id DESC LIMIT 100`,
    ).all(req.user.company_id, req.user.id)
    : req.user.role === 'superuser'
      ? db.prepare(
        `SELECT r.*, u.name AS submitter_name, c.name AS company_name
         FROM user_reports r
         JOIN users u ON u.id = r.submitted_by AND u.company_id = r.company_id
         JOIN companies c ON c.id = r.company_id
         ORDER BY r.id DESC LIMIT 100`,
      ).all()
    : db.prepare(
      `SELECT r.*, u.name AS submitter_name FROM user_reports r
       JOIN users u ON u.id = r.submitted_by AND u.company_id = r.company_id
       WHERE r.company_id = ? ORDER BY r.id DESC LIMIT 100`,
    ).all(req.user.company_id)
  res.json({ reports })
})

app.post('/api/reports', requireAuth, (req, res) => {
  const type = req.body?.type
  const subject = sanitizeString(req.body?.subject, 120)
  const description = sanitizeString(req.body?.description, 3000)
  if (!['bug', 'suggestion'].includes(type)) {
    return res.status(400).json({ error: 'Choose Bug report or Suggestion.' })
  }
  if (!subject || !description) {
    return res.status(400).json({ error: 'A subject and description are required.' })
  }
  const result = db.prepare(
    'INSERT INTO user_reports (company_id, submitted_by, type, subject, description) VALUES (?, ?, ?, ?, ?)',
  ).run(req.user.company_id, req.user.id, type, subject, description)
  logAudit({ actorUserId: req.user.id, action: 'user_report.submitted', targetType: 'user_report', targetId: result.lastInsertRowid })
  const report = db.prepare(
    `SELECT r.*, u.name AS submitter_name FROM user_reports r
     JOIN users u ON u.id = r.submitted_by WHERE r.id = ? AND r.company_id = ?`,
  ).get(result.lastInsertRowid, req.user.company_id)
  res.status(201).json({ report })
})

app.get('/api/export/:type', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const type = req.params.type
  let rows = []
  if (type === 'tasks' || type === 'invoices') rows = db.prepare('SELECT id, date, customer, location, status, priority, fee, payment_state, created_at FROM tasks WHERE company_id = ?').all(req.user.company_id)
  else if (type === 'customers') rows = db.prepare('SELECT * FROM customers WHERE company_id = ?').all(req.user.company_id)
  else if (type === 'time_logs') rows = db.prepare('SELECT * FROM task_time_logs WHERE company_id = ?').all(req.user.company_id)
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
  const tasks = db.prepare('SELECT id, date, customer, location, status FROM tasks WHERE company_id = ? AND (customer LIKE ? OR location LIKE ?) LIMIT 10').all(req.user.company_id, q, q)
  const customers = db.prepare('SELECT id, name, email, phone FROM customers WHERE company_id = ? AND (name LIKE ? OR email LIKE ?) LIMIT 10').all(req.user.company_id, q, q)
  const users = db.prepare('SELECT id, name, email, role FROM users WHERE company_id = ? AND (name LIKE ? OR email LIKE ?) LIMIT 10').all(req.user.company_id, q, q)
  res.json({ tasks, customers, users })
})

app.get('/api/notifications', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? AND company_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id, req.user.company_id)
  res.json({ notifications: rows })
})

app.post('/api/notifications/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND company_id = ?').run(req.user.id, req.user.company_id)
  res.json({ ok: true })
})

app.get('/api/audit-log', requireAuth, requireRole('superuser', 'admin'), (req, res) => {
  const rows = db.prepare(
    'SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id AND u.company_id = a.company_id WHERE a.company_id = ? ORDER BY a.id DESC LIMIT 100',
  ).all(req.user.company_id)
  res.json({ logs: rows })
})

app.get('/api/settings', requireAuth, (req, res) => {
  res.json({ settings: getSettingsMap(req.user.company_id) })
})

app.put('/api/settings', requireAuth, requireRole('superuser'), (req, res) => {
  const upsert = db.prepare(
    `INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value`,
  )
  for (const [k, v] of Object.entries(req.body || {})) {
    const safeKey = sanitizeString(k, 50)
    const safeVal = sanitizeString(v, 1000)
    if (safeKey) {
      if (safeKey === 'company_name' && safeVal.length < 2) {
        return res.status(400).json({ error: 'Company name must have at least 2 characters.' })
      }
      if (safeKey === 'company_name') {
        try {
          db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(safeVal, req.user.company_id)
        } catch (error) {
          if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ error: 'A company with that name already exists.' })
          }
          throw error
        }
      }
      upsert.run(req.user.company_id, safeKey, safeVal)
    }
  }
  logAudit({ actorUserId: req.user.id, action: 'settings.updated', targetType: 'settings' })
  res.json({ settings: getSettingsMap(req.user.company_id) })
})

const requireDatabaseInspector = [requireAuth, requireRole('superuser'), requireRecentSuperuserConfirmation]

app.use('/api/admin/db', ...requireDatabaseInspector, (req, res, next) => {
  const startedAt = performance.now()
  const sql = req.method === 'POST' && req.path === '/query' && typeof req.body?.sql === 'string'
    ? req.body.sql
    : ''
  const sqlHash = sql ? crypto.createHash('sha256').update(sql).digest('hex') : undefined
  const type = sql ? leadingSqlKeyword(sql) : undefined
  res.once('finish', () => {
    if (res.statusCode >= 400) {
      auditDatabaseAction(req, 'database.admin.request.failed', {
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        ...(type ? { type } : {}),
        ...(sqlHash ? { sqlHash } : {}),
        durationMs: Math.round(performance.now() - startedAt),
      })
    }
  })
  next()
})

app.get('/api/admin/db/metrics', (req, res) => {
  const accountCounts = db.prepare(
    `SELECT
      COUNT(*) AS totalAccounts,
      SUM(CASE WHEN active = 1 AND approval_status = 'approved' THEN 1 ELSE 0 END) AS activeAccounts,
      SUM(CASE WHEN role = 'worker' THEN 1 ELSE 0 END) AS workerAccounts,
      SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS adminAccounts,
      SUM(CASE WHEN role = 'superuser' THEN 1 ELSE 0 END) AS superuserAccounts
     FROM users`,
  ).get()
  const metrics = {
    websiteViews: db.prepare('SELECT COUNT(*) AS count FROM page_views').get().count,
    logins: db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE action = 'auth.login'").get().count,
    ...accountCounts,
    onlineAccounts: db.prepare('SELECT COUNT(DISTINCT user_id) AS count FROM sessions WHERE expires_at > ? AND last_seen_at >= ?')
      .get(Date.now(), Date.now() - ONLINE_ACCOUNT_WINDOW_MS).count,
    companies: db.prepare('SELECT COUNT(*) AS count FROM companies').get().count,
    tasks: db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count,
  }
  auditDatabaseAction(req, 'database.metrics.viewed', { onlineWindowMinutes: 10 })
  res.json({ metrics })
})

app.get('/api/admin/db/tables', (req, res) => {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all().map(({ name }) => {
    const table = getAdminDbTable(name)
    const rowCount = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`).get().count
    return { name, rowCount, columns: table.columns }
  })
  auditDatabaseAction(req, 'database.tables.listed', { tableCount: tables.length })
  res.json({ tables })
})

app.get('/api/admin/db/tables/:tableName', (req, res) => {
  const table = getAdminDbTable(req.params.tableName)
  if (!table) return res.status(404).json({ error: 'Table not found.' })

  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit)
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset)
  const search = String(req.query.search || '')
  const defaultSortColumn = table.primaryKey.find((column) => !isSensitiveDbColumn(column.name))
    || table.columns.find((column) => !isSensitiveDbColumn(column.name))
  const sortBy = req.query.sortBy === undefined ? defaultSortColumn?.name : String(req.query.sortBy)
  const sortDir = String(req.query.sortDir || 'asc').toUpperCase()
  if (!Number.isInteger(limit) || limit < 1 || limit > DB_PAGE_SIZE_MAX) {
    return res.status(400).json({ error: `limit must be an integer from 1 to ${DB_PAGE_SIZE_MAX}.` })
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return res.status(400).json({ error: 'offset must be a non-negative integer.' })
  }
  if (search.length > 200) return res.status(400).json({ error: 'search must be 200 characters or fewer.' })
  if (!sortBy || !table.columns.some((column) => column.name === sortBy) || isSensitiveDbColumn(sortBy)) {
    return res.status(400).json({ error: 'sortBy must identify a visible table column.' })
  }
  if (!['ASC', 'DESC'].includes(sortDir)) return res.status(400).json({ error: 'sortDir must be asc or desc.' })

  const searchableColumns = table.columns.filter((column) => !isSensitiveDbColumn(column.name))
  const whereSql = search && searchableColumns.length
    ? ` WHERE (${searchableColumns.map((column) => `CAST(${quoteIdentifier(column.name)} AS TEXT) LIKE ?`).join(' OR ')})`
    : search ? ' WHERE 0' : ''
  const searchValues = search ? searchableColumns.map(() => `%${search}%`) : []
  const quotedTable = quoteIdentifier(table.name)
  const total = db.prepare(`SELECT COUNT(*) AS count FROM ${quotedTable}${whereSql}`).get(...searchValues).count
  const rows = db.prepare(
    `SELECT * FROM ${quotedTable}${whereSql} ORDER BY ${quoteIdentifier(sortBy)} ${sortDir} LIMIT ? OFFSET ?`,
  ).all(...searchValues, limit, offset).map((row) => redactDbRow(row, table.columns))
  auditDatabaseAction(req, 'database.table.rows.viewed', {
    table: table.name,
    limit,
    offset,
    searchLength: search.length,
    sortBy,
    sortDir,
  })
  res.json({
    table: table.name,
    columns: table.columns,
    primaryKey: table.primaryKey.map((column) => column.name),
    rows,
    total,
    limit,
    offset,
  })
})

app.post('/api/admin/db/tables/:tableName/rows', (req, res) => {
  const table = getAdminDbTable(req.params.tableName)
  if (!table) return res.status(404).json({ error: 'Table not found.' })
  if (['sessions', 'audit_log'].includes(table.name)) {
    return res.status(403).json({ error: 'This system table is read-only in Database Inspector.' })
  }
  let entries
  try {
    entries = normalizeDbRowInput(req.body?.row, table.columns)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }

  try {
    const quotedTable = quoteIdentifier(table.name)
    const insertSql = entries.length
      ? `INSERT INTO ${quotedTable} (${entries.map(([name]) => quoteIdentifier(name)).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`
      : `INSERT INTO ${quotedTable} DEFAULT VALUES`
    const execute = db.transaction(() => {
      const result = db.prepare(insertSql).run(...entries.map(([, value]) => value))
      assertDbAdminSessionIntact(req)
      auditDatabaseAction(req, 'database.table.row.inserted', {
        table: table.name,
        columns: entries.map(([name]) => name),
      })
      return result
    })
    const result = execute()
    res.status(201).json({ ok: true, id: result.lastInsertRowid ?? null })
  } catch (error) {
    res.status(error instanceof DatabaseAdminError ? error.status : 400).json({ error: error.message })
  }
})

app.put('/api/admin/db/tables/:tableName/rows/:id', (req, res) => {
  const table = getAdminDbTable(req.params.tableName)
  if (!table) return res.status(404).json({ error: 'Table not found.' })
  if (['sessions', 'audit_log'].includes(table.name)) {
    return res.status(403).json({ error: 'This system table is read-only in Database Inspector.' })
  }
  if (table.primaryKey.length !== 1) {
    return res.status(400).json({ error: 'Editing requires a table with a single-column primary key.' })
  }
  const primaryKey = table.primaryKey[0]
  let id
  let entries
  try {
    id = getDbRowId(primaryKey, req.params.id)
    entries = normalizeDbRowInput(req.body?.row, table.columns)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }
  if (!entries.length) return res.status(400).json({ error: 'Provide at least one field to update.' })
  if (entries.some(([name]) => name === primaryKey.name)) {
    return res.status(400).json({ error: 'Primary keys cannot be changed in the table editor.' })
  }

  if (table.name === 'users' && id === req.user.id) {
    const role = entries.find(([name]) => name === 'role')?.[1]
    const active = entries.find(([name]) => name === 'active')?.[1]
    if ((role !== undefined && role !== 'superuser') || (active !== undefined && [0, false, '0'].includes(active))) {
      return res.status(403).json({ error: 'You cannot demote or deactivate your current superuser account.' })
    }
  }

  try {
    const assignments = entries.map(([name]) => `${quoteIdentifier(name)} = ?`).join(', ')
    const execute = db.transaction(() => {
      const result = db.prepare(
        `UPDATE ${quoteIdentifier(table.name)} SET ${assignments} WHERE ${quoteIdentifier(primaryKey.name)} = ?`,
      ).run(...entries.map(([, value]) => value), id)
      if (!result.changes) throw new DatabaseAdminError(404, 'Row not found.')
      assertDbAdminSessionIntact(req)
      auditDatabaseAction(req, 'database.table.row.updated', {
        table: table.name,
        id,
        columns: entries.map(([name]) => name),
      })
      return result
    })
    execute()
    res.json({ ok: true })
  } catch (error) {
    res.status(error instanceof DatabaseAdminError ? error.status : 400).json({ error: error.message })
  }
})

app.delete('/api/admin/db/tables/:tableName/rows/:id', (req, res) => {
  const table = getAdminDbTable(req.params.tableName)
  if (!table) return res.status(404).json({ error: 'Table not found.' })
  if (!req.body?.confirmDelete) return res.status(400).json({ error: 'Set confirmDelete to true to delete a row.' })
  if (['sessions', 'audit_log', 'companies'].includes(table.name)) {
    return res.status(403).json({ error: 'This table is read-only in Database Inspector.' })
  }
  if (table.primaryKey.length !== 1) {
    return res.status(400).json({ error: 'Deleting requires a table with a single-column primary key.' })
  }
  const primaryKey = table.primaryKey[0]
  let id
  try {
    id = getDbRowId(primaryKey, req.params.id)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }
  if (table.name === 'users' && id === req.user.id) {
    return res.status(403).json({ error: 'You cannot delete your current superuser account.' })
  }

  try {
    const execute = db.transaction(() => {
      const result = db.prepare(
        `DELETE FROM ${quoteIdentifier(table.name)} WHERE ${quoteIdentifier(primaryKey.name)} = ?`,
      ).run(id)
      if (!result.changes) throw new DatabaseAdminError(404, 'Row not found.')
      assertDbAdminSessionIntact(req)
      auditDatabaseAction(req, 'database.table.row.deleted', { table: table.name, id })
      return result
    })
    execute()
    res.json({ ok: true })
  } catch (error) {
    res.status(error instanceof DatabaseAdminError ? error.status : 400).json({ error: error.message })
  }
})

app.post('/api/admin/db/query', (req, res) => {
  const sql = typeof req.body?.sql === 'string' ? req.body.sql.trim() : ''
  if (!sql || sql.length > 20_000) {
    return res.status(400).json({ error: 'SQL is required and must be 20,000 characters or fewer.' })
  }
  let type = leadingSqlKeyword(sql)
  let preparedStatement
  if (type === 'WITH') {
    try {
      preparedStatement = db.prepare(sql)
      if (!preparedStatement.reader) {
        return res.status(400).json({ error: 'WITH statements must contain a read-only SELECT.' })
      }
      type = 'SELECT'
    } catch (error) {
      return res.status(400).json({ error: error.message })
    }
  }
  if (!['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALTER'].includes(type)) {
    return res.status(400).json({ error: 'Only SELECT, INSERT, UPDATE, DELETE, and ALTER statements are supported.' })
  }
  if (type !== 'SELECT' && req.body?.confirmWrite !== true) {
    return res.status(400).json({ error: 'Set confirmWrite to true to run a database write.' })
  }
  if (type !== 'SELECT' && /\baudit_log\b/i.test(sql)) {
    return res.status(403).json({ error: 'The audit log is protected from SQL Console writes.' })
  }

  const startedAt = performance.now()
  const sqlHash = crypto.createHash('sha256').update(sql).digest('hex')
  try {
    const statement = preparedStatement || db.prepare(sql)
    if (type === 'SELECT') {
      if (!statement.reader) throw new DatabaseAdminError(400, 'The SQL statement is not a read-only SELECT.')
      const { rows, truncated } = collectSqlRows(statement, DB_QUERY_ROW_MAX)
      const durationMs = Math.round(performance.now() - startedAt)
      auditDatabaseAction(req, 'database.query.executed', {
        type,
        sqlHash,
        rowCount: rows.length,
        truncated,
        durationMs,
      })
      return res.json({
        type,
        rows,
        columns: Object.keys(rows[0] || {}),
        rowCount: rows.length,
        truncated,
        durationMs,
      })
    }
    if (statement.reader) {
      throw new DatabaseAdminError(400, 'Write statements using RETURNING are not supported in SQL Console.')
    }

    const execute = db.transaction(() => {
      const result = statement.run()
      assertDbAdminSessionIntact(req)
      const durationMs = Math.round(performance.now() - startedAt)
      auditDatabaseAction(req, 'database.query.write_executed', {
        type,
        sqlHash,
        changes: result.changes,
        durationMs,
      })
      return result
    })
    const result = execute()
    res.json({
      type,
      changes: result.changes,
      lastInsertRowid: result.lastInsertRowid ?? null,
      durationMs: Math.round(performance.now() - startedAt),
    })
  } catch (error) {
    res.status(error instanceof DatabaseAdminError ? error.status : 400).json({ error: error.message })
  }
})

app.get('/api/admin/db/backup', async (req, res) => {
  const backupPath = path.join(
    path.dirname(databasePath),
    `taskit-db-inspector-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.sqlite`,
  )
  try {
    await db.backup(backupPath)
    auditDatabaseAction(req, 'database.backup.downloaded', { database: path.basename(databasePath) })
    res.download(backupPath, 'taskit-backup.sqlite', (error) => {
      fs.unlink(backupPath, (unlinkError) => {
        if (unlinkError) console.error('Could not remove temporary database backup:', unlinkError.message)
      })
      if (error) console.error('Database Inspector backup download failed:', error.message)
    })
  } catch (error) {
    fs.unlink(backupPath, () => {})
    console.error('Database Inspector backup failed:', error.message)
    res.status(500).json({ error: 'Could not create database backup.' })
  }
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
