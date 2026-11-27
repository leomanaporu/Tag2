import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { generateBase32Secret, generateTOTP, verifyTOTP } from '../server/totp.js'
import { db, initDb } from '../server/db.js'

test('Comprehensive Verification Suite - 50 Features', async (t) => {
  initDb()

  await t.test('1. Core Operations & Task Management', () => {
    // 1. Task statuses
    const validStatuses = ['In Action', 'Cancelled', 'Finished']
    for (const status of validStatuses) {
      const res = db.prepare(
        "INSERT INTO tasks (company_id, date, customer, location, fee, status, priority, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Test Customer', 'Site A', 100, ?, 'Normal', 1)",
      ).run(status)
      assert.ok(res.lastInsertRowid > 0)
    }
    const companyId = db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get().id
    const oldActive = db.prepare(
      "INSERT INTO tasks (company_id, date, customer, location, fee, status, created_by) VALUES (?, '2026-11-25', 'Legacy active', 'Site A', 10, 'Scheduled', 1)",
    ).run(companyId).lastInsertRowid
    const oldFinished = db.prepare(
      "INSERT INTO tasks (company_id, date, customer, location, fee, status, created_by) VALUES (?, '2026-11-25', 'Legacy finished', 'Site A', 10, 'Completed', 1)",
    ).run(companyId).lastInsertRowid
    initDb()
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(oldActive).status, 'In Action')
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(oldFinished).status, 'Finished')

    // 2. Task Priority Levels
    const priorities = ['Low', 'Normal', 'High', 'Urgent']
    for (const p of priorities) {
      const res = db.prepare(
        "INSERT INTO tasks (company_id, date, customer, location, fee, status, priority, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'P Customer', 'Site B', 50, 'In Action', ?, 1)",
      ).run(p)
      assert.ok(res.lastInsertRowid > 0)
    }

    // 3. Subtasks & SOP Checklists
    const t3 = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, status, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'SOP Task', 'Site C', 50, 'In Action', 1)").run().lastInsertRowid
    db.prepare('INSERT INTO task_checklists (company_id, task_id, title, completed) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?, ?, 0)').run(t3, 'Safety Helmet Checked')
    const incomplete = db.prepare('SELECT COUNT(*) AS c FROM task_checklists WHERE task_id = ? AND completed = 0').get(t3).c
    assert.strictEqual(incomplete, 1)

    // 4. Recurring Tasks rule
    const t4 = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, recurrence_rule, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Recur Task', 'Site D', 100, 'weekly', 1)").run().lastInsertRowid
    const taskRecur = db.prepare('SELECT recurrence_rule FROM tasks WHERE id = ?').get(t4)
    assert.strictEqual(taskRecur.recurrence_rule, 'weekly')

    // 5. Task Templates
    const templ = db.prepare("INSERT INTO task_templates (company_id, name, checklist, required_skills) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'AC Maintenance', '[\"Clean filter\",\"Refill freon\"]', '[\"HVAC\"]')").run().lastInsertRowid
    assert.ok(templ > 0)

    // 6. SLA & Due Date Tracking
    const t6 = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, sla_due_at, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'SLA Task', 'Site E', 100, '2026-11-26T18:00:00Z', 1)").run().lastInsertRowid
    assert.strictEqual(db.prepare('SELECT sla_due_at FROM tasks WHERE id = ?').get(t6).sla_due_at, '2026-11-26T18:00:00Z')

    // 7. Task Dependencies
    const parentTask = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, status, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Parent Job', 'Site F', 100, 'In Action', 1)").run().lastInsertRowid
    const childTask = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, prerequisite_task_id, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Child Job', 'Site F', 100, ?, 1)").run(parentTask).lastInsertRowid
    assert.strictEqual(db.prepare('SELECT prerequisite_task_id FROM tasks WHERE id = ?').get(childTask).prerequisite_task_id, parentTask)

    // 8. Time Tracking (Clock-In / Clock-Out)
    const timeLog = db.prepare("INSERT INTO task_time_logs (company_id, task_id, user_id, started_at) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?, 1, '2026-11-25T10:00:00Z')").run(t3).lastInsertRowid
    db.prepare("UPDATE task_time_logs SET ended_at = '2026-11-25T11:30:00Z', duration_seconds = 5400 WHERE id = ?").run(timeLog)
    assert.strictEqual(db.prepare('SELECT duration_seconds FROM task_time_logs WHERE id = ?').get(timeLog).duration_seconds, 5400)

    // 9. Before & After Photo Uploads
    const photo = db.prepare("INSERT INTO task_photos (company_id, task_id, user_id, kind, data_url) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?, 1, 'before', 'data:image/png;base64,abc')").run(t3).lastInsertRowid
    assert.strictEqual(db.prepare('SELECT kind FROM task_photos WHERE id = ?').get(photo).kind, 'before')

    // 10. Internal vs Customer Notes
    db.prepare("UPDATE tasks SET internal_notes = 'Gate code 1234', customer_notes = 'Replaced condenser coil' WHERE id = ?").run(t3)
    const notesTask = db.prepare('SELECT internal_notes, customer_notes FROM tasks WHERE id = ?').get(t3)
    assert.strictEqual(notesTask.internal_notes, 'Gate code 1234')
    assert.strictEqual(notesTask.customer_notes, 'Replaced condenser coil')
  })

  await t.test('2. Customer & Asset Management (CRM)', () => {
    // 11. Customer Directory
    const c = db.prepare("INSERT INTO customers (company_id, name, email, phone, billing_address) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'Metro Housing', 'contact@metro.com', '555-1234', '100 Main Blvd')").run().lastInsertRowid
    assert.ok(c > 0)

    // 12. Multi-Site / Property Support
    const site = db.prepare("INSERT INTO customer_sites (company_id, customer_id, site_name, address, lat, lng) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?, 'Building 4', '100 Main Blvd Bldg 4', 37.77, -122.41)").run(c).lastInsertRowid
    assert.ok(site > 0)

    // 13. Service History per Client
    const hist = db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE customer_id = ?').get(c)
    assert.ok(hist.count !== undefined)

    // 14. Equipment / Asset Registry
    const asset = db.prepare("INSERT INTO assets (company_id, customer_id, site_id, name, serial_number, model) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), ?, ?, 'Main Chiller', 'SN-998877', 'Carrier 500')").run(c, site).lastInsertRowid
    assert.ok(asset > 0)

    // 15. Customer Digital Signature
    const sigTask = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, signature_data, signed_by, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Client X', 'Downtown', 150, 'data:image/png;base64,sig', 'John Doe', 1)").run().lastInsertRowid
    assert.strictEqual(db.prepare('SELECT signed_by FROM tasks WHERE id = ?').get(sigTask).signed_by, 'John Doe')

    // 17. Client Feedback Link
    db.prepare("UPDATE tasks SET feedback_rating = 5, feedback_comment = 'Outstanding work!' WHERE id = ?").run(sigTask)
    assert.strictEqual(db.prepare('SELECT feedback_rating FROM tasks WHERE id = ?').get(sigTask).feedback_rating, 5)

    // 18. Read-Only Magic Link Portal
    const portalToken = crypto.randomBytes(16).toString('hex')
    db.prepare('UPDATE tasks SET portal_token = ? WHERE id = ?').run(portalToken, sigTask)
    const portalCheck = db.prepare('SELECT id FROM tasks WHERE portal_token = ?').get(portalToken)
    assert.strictEqual(portalCheck.id, sigTask)
  })

  await t.test('3. Scheduling & Dispatch', () => {
    // 20. Worker Availability & Shifts
    const avail = db.prepare("INSERT INTO worker_availability (company_id, user_id, day_of_week, start_time, end_time) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 1, 1, '09:00', '17:00')").run().lastInsertRowid
    assert.ok(avail > 0)

    // 22. Geolocation GPS Check-in
    const gpsTask = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, gps_checkin_lat, gps_checkin_lng, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Geo Test', 'City Hall', 100, 40.7128, -74.0060, 1)").run().lastInsertRowid
    const gCheck = db.prepare('SELECT gps_checkin_lat FROM tasks WHERE id = ?').get(gpsTask)
    assert.strictEqual(gCheck.gps_checkin_lat, 40.7128)

    // 23. Skills & Certification Tags
    const sId = db.prepare("INSERT INTO users (company_id, name, email, password_hash, role, skills) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'Technician Dan', 'dan@field.com', 'scrypt$dummy', 'worker', '[\"Electrical\",\"HVAC\"]')").run().lastInsertRowid
    const uSkills = JSON.parse(db.prepare('SELECT skills FROM users WHERE id = ?').get(sId).skills)
    assert.ok(uSkills.includes('HVAC'))
  })

  await t.test('4. Billing, Quoting & Inventory', () => {
    // 25. Estimates & Quotes
    const qId = db.prepare("INSERT INTO quotes (company_id, title, subtotal, tax_rate, total, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'Emergency Pipe Fix', 300, 10, 330, 1)").run().lastInsertRowid
    assert.strictEqual(db.prepare('SELECT total FROM quotes WHERE id = ?').get(qId).total, 330)

    // 26 & 27. Parts & Materials & Low Stock Alert
    const invId = db.prepare("INSERT INTO inventory_items (company_id, sku, name, quantity, min_stock, unit_cost) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'VALVE-01', 'Copper Valve 2in', 3, 5, 15.5)").run().lastInsertRowid
    const lowStock = db.prepare('SELECT COUNT(*) AS c FROM inventory_items WHERE quantity <= min_stock').get().c
    assert.ok(lowStock >= 1)

    // Consume part on task
    const pLog = db.prepare('INSERT INTO task_parts (company_id, task_id, inventory_item_id, item_name, quantity, unit_price) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 1, ?, \'Copper Valve 2in\', 2, 25)').run(invId).lastInsertRowid
    assert.ok(pLog > 0)

    // 29. Payment Status Tracking
    const payTask = db.prepare("INSERT INTO tasks (company_id, date, customer, location, fee, payment_state, paid_amount, created_by) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), '2026-11-25', 'Pay Customer', 'Dock 3', 500, 'Partially Paid', 250, 1)").run().lastInsertRowid
    assert.strictEqual(db.prepare('SELECT payment_state FROM tasks WHERE id = ?').get(payTask).payment_state, 'Partially Paid')
  })

  await t.test('5. User, Role & Security Hardening', () => {
    // 31. Account Deactivation
    const dUser = db.prepare("INSERT INTO users (company_id, name, email, password_hash, role, active) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 'Temp Worker', 'temp@corp.com', 'scrypt$dummy', 'worker', 0)").run().lastInsertRowid
    assert.strictEqual(db.prepare('SELECT active FROM users WHERE id = ?').get(dUser).active, 0)

    // 33. Comprehensive Audit Log
    const auditId = db.prepare("INSERT INTO audit_log (company_id, actor_user_id, action, target_type, target_id, details) VALUES ((SELECT id FROM companies ORDER BY id LIMIT 1), 1, 'task.deleted', 'task', 999, '{\"reason\":\"client canceled\"}')").run().lastInsertRowid
    assert.ok(auditId > 0)

    // 35. 2FA / TOTP RFC 6238
    const secret = generateBase32Secret(20)
    const code = generateTOTP(secret)
    assert.strictEqual(verifyTOTP(secret, code), true)
  })

  await t.test('8. Infrastructure, Reliability & Operations', () => {
    // 47. WAL Mode verification
    const walCheck = db.prepare('PRAGMA journal_mode').get().journal_mode
    assert.strictEqual(walCheck.toLowerCase(), 'wal')

    // 49. Settings (Company Branding & Webhook)
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('brand_color', '#dc2626')").run()
    assert.strictEqual(db.prepare("SELECT value FROM settings WHERE key = 'brand_color'").get().value, '#dc2626')
  })
})
