import nodemailer from 'nodemailer'
import { escapeHtml } from './sanitize.js'

export const sendVerificationEmail = async ({ recipient, verificationUrl }) => {
  const host = String(process.env.SMTP_HOST || '').trim()
  if (!host) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SMTP_HOST must be configured to send verification emails in production.')
    }
    console.info(`TaskIT verification link: ${verificationUrl}`)
    return
  }

  const from = String(process.env.SMTP_FROM || '').trim()
  if (!from) throw new Error('SMTP_FROM must be configured when SMTP_HOST is set.')

  const user = String(process.env.SMTP_USER || '').trim()
  const password = String(process.env.SMTP_PASS || '')
  if (Boolean(user) !== Boolean(password)) {
    throw new Error('SMTP_USER and SMTP_PASS must either both be set or both be empty.')
  }

  const port = Number(process.env.SMTP_PORT || 587)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be a valid TCP port.')
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    ...(user ? { auth: { user, pass: password } } : {}),
  })

  const escapedUrl = escapeHtml(verificationUrl)
  await transporter.sendMail({
    from,
    to: recipient,
    subject: 'Verify your TaskIT email address',
    text: `Verify your email address to start your TaskIT 3-day free trial:\n\n${verificationUrl}\n\nThis link expires in 24 hours.`,
    html: `<p>Verify your email address to start your TaskIT 3-day free trial.</p><p><a href="${escapedUrl}">Verify email address</a></p><p>This link expires in 24 hours.</p>`,
  })
}
