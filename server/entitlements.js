import { db } from './db.js'

const graceMs = Math.max(0, Number(process.env.PAST_DUE_GRACE_DAYS || 7) || 7) * 86400000

export const getCompany = (companyId) => db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId)

export const expireTrialIfNeeded = (companyId) => {
  const company = getCompany(companyId)
  if (!company || company.status !== 'trialing' || !company.trial_ends_at) return company
  if (Date.parse(company.trial_ends_at) <= Date.now()) {
    db.prepare("UPDATE companies SET status = 'expired', status_changed_at = datetime('now') WHERE id = ?").run(companyId)
    return getCompany(companyId)
  }
  return company
}

export const getEntitlements = (company) => {
  const status = String(company?.status || 'active')
  const now = Date.now()
  const trialEnd = company?.trial_ends_at ? Date.parse(company.trial_ends_at) : null
  const trialDaysLeft = status === 'trialing' && Number.isFinite(trialEnd)
    ? Math.max(0, Math.ceil((trialEnd - now) / 86400000)) : 0
  const statusChanged = company?.status_changed_at ? Date.parse(company.status_changed_at) : null
  const pastDueGraceExpired = status === 'past_due' && Number.isFinite(statusChanged) && now - statusChanged > graceMs
  const isExpired = status === 'expired' || pastDueGraceExpired || (status === 'trialing' && Number.isFinite(trialEnd) && trialEnd <= now)
  return {
    seatLimit: Number(company?.seat_limit || 0),
    brandingAllowed: ['partner', 'team', 'business'].includes(company?.plan),
    contactCardAllowed: company?.plan === 'partner',
    writable: status === 'active' || (status === 'trialing' && !isExpired) || (status === 'past_due' && !pastDueGraceExpired),
    isExpired,
    trialDaysLeft,
  }
}
