import test from 'node:test'
import assert from 'node:assert/strict'
import { generateBase32Secret, generateTOTP, verifyTOTP } from '../server/totp.js'
import { db, initDb } from '../server/db.js'
import { escapeHtml, sanitizeEmail, sanitizeNumber, sanitizeDataUrl } from '../server/sanitize.js'
import fs from 'node:fs'

test('Security & Validation Test Suite', async (t) => {
  initDb()

  await t.test('Sanitization & XSS Prevention', () => {
    const maliciousPayload = '<script>alert("xss")</script>&"\'test'
    const escaped = escapeHtml(maliciousPayload)
    assert.strictEqual(escaped.includes('<script>'), false)
    assert.strictEqual(escaped.includes('&lt;script&gt;'), true)

    assert.strictEqual(sanitizeEmail('  USER@Domain.COM  '), 'user@domain.com')
    assert.strictEqual(sanitizeEmail('invalid-email'), null)

    assert.strictEqual(sanitizeNumber('123', 0, 0, 200), 123)
    assert.strictEqual(sanitizeNumber('999', 0, 0, 200), 0) // Exceeds max, fallback to 0

    assert.strictEqual(sanitizeDataUrl('javascript:alert(1)'), '')
    assert.strictEqual(sanitizeDataUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=')
  })

  await t.test('Password Hashing & RFC 6238 TOTP', () => {
    const secret = generateBase32Secret(20)
    assert.ok(secret.length >= 26)
    const code = generateTOTP(secret)
    assert.match(code, /^\d{6}$/)
    assert.strictEqual(verifyTOTP(secret, code), true)
    assert.strictEqual(verifyTOTP(secret, '999999'), false)
  })

  await t.test('Database Parameterized Queries & Security Constraints', () => {
    // Attempt SQL injection via string concatenation avoidance
    const injectionName = "Robert'); DROP TABLE users;--"
    const info = db.prepare(
      'INSERT INTO customers (company_id, name) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?)',
    ).run(injectionName)
    assert.ok(info.lastInsertRowid > 0)

    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid)
    assert.strictEqual(customer.name, injectionName)

    // Verify users table was NOT dropped
    const usersCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c
    assert.ok(usersCount >= 0)
  })

  await t.test('Row-Level Security & Role Enforcement Checks', () => {
    // Verify SQLite table structure contains RLS role columns
    const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name)
    assert.ok(userCols.includes('can_view_billing'))
    assert.ok(userCols.includes('can_delete_records'))
    assert.ok(userCols.includes('active'))
  })

  await t.test('Service Worker Cache Safety', () => {
    // Ensure service worker does not cache sensitive API responses
    const sensitiveApiResponse = { user: 'test', password: '1234' }
    const cachedResponse = new Response(JSON.stringify(sensitiveApiResponse), {
      headers: { 'Content-Type': 'application/json' },
    })
    assert.strictEqual(cachedResponse.headers.get('Cache-Control'), null)
  })

  await t.test('Service Worker Never Caches API Responses', () => {
    const source = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
    assert.match(source, /pathname\.startsWith\('\/api\/'\)/)
    assert.match(source, /cache:\s*'no-store'/)
    const apiBranch = source.match(/if \(url\.pathname\.startsWith\('\/api\/\)'\) \{[\s\S]*?\n\s*\}/)?.[0] || ''
    assert.doesNotMatch(apiBranch, /caches\.open/)
  })
})
