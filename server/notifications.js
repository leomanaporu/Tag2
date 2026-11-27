import { db, getSettingsMap } from './db.js'

export const logAudit = ({ actorUserId = null, action, targetType = 'task', targetId = null, details = {}, ipAddress = '' }) => {
  const companyId = actorUserId
    ? db.prepare('SELECT company_id FROM users WHERE id = ?').get(actorUserId)?.company_id
    : db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()?.id
  db.prepare(
    `INSERT INTO audit_log (actor_user_id, company_id, action, target_type, target_id, task_id, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    actorUserId,
    companyId,
    action,
    targetType,
    targetId,
    targetType === 'task' ? targetId : null,
    JSON.stringify(details),
    ipAddress,
  )
}

export const createNotification = ({ userId, title, message, link = '' }) => {
  if (!userId) return
  const companyId = db.prepare('SELECT company_id FROM users WHERE id = ?').get(userId)?.company_id
  if (!companyId) return
  db.prepare(
    'INSERT INTO notifications (company_id, user_id, title, message, link) VALUES (?, ?, ?, ?, ?)',
  ).run(companyId, userId, title, message, link)
}

export const dispatchWebhook = async (event, payload, companyId) => {
  try {
    const settings = getSettingsMap(companyId)
    const webhookUrl = settings.webhook_url?.trim()
    if (!webhookUrl) return
    let allowedEvents = []
    try {
      allowedEvents = JSON.parse(settings.webhook_events || '[]')
    } catch {
      allowedEvents = []
    }
    if (allowedEvents.length > 0 && !allowedEvents.includes(event)) return

    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        company: settings.company_name,
        payload,
      }),
    })
  } catch (err) {
    console.warn('Webhook dispatch failed:', err.message)
  }
}

export const sendCustomerNotification = async ({ task, event, recipientEmail = '' }) => {
  const settings = getSettingsMap(task.company_id)
  await dispatchWebhook(event, {
    taskId: task.id,
    customer: task.customer,
    status: task.status,
    location: task.location,
  }, task.company_id)
  if (settings.smtp_host && recipientEmail) {
    // Log transactional email dispatch (ready for SMTP relay or external mailer)
    console.info(`[SMTP:${settings.smtp_host}] To=${recipientEmail} Event=${event} Task=#${task.id}`)
  }
}
