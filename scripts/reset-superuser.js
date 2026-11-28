import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { db, initDb } from '../server/db.js'

const scrypt = promisify(crypto.scrypt)

const [, , emailArg, newPassword] = process.argv
if (!emailArg || !newPassword || newPassword.length < 12) {
  console.error('Usage: npm run superuser:reset -- <superuser-email> <new-password (min 12 chars)>')
  process.exit(1)
}

initDb()

const user = db.prepare("SELECT id, email FROM users WHERE lower(email) = lower(?) AND role = 'superuser'").get(emailArg.trim())
if (!user) {
  console.error(`No superuser account found for email: ${emailArg}`)
  process.exit(1)
}

const salt = crypto.randomBytes(16).toString('hex')
const derived = await scrypt(newPassword, salt, 64)
const passwordHash = `scrypt$${salt}$${derived.toString('hex')}`

db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(passwordHash, user.id)
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)

console.log(`Superuser password updated for ${user.email} and active sessions cleared.`)
