import { db } from './db.js'

const STANDARD_FEATURES = ['shared_tasks', 'customers', 'inventory', 'worker_accounts']

export const PREMIUM_FEATURES = []

export const PLAN_CONFIG = {
  managed: {
    features: STANDARD_FEATURES,
    includesPremium: true,
    limits: { maxWorkers: null },
    writable: true,
  },
  trial: {
    features: STANDARD_FEATURES,
    includesPremium: false,
    limits: { maxWorkers: null },
    writable: true,
  },
  active: {
    features: STANDARD_FEATURES,
    includesPremium: true,
    limits: { maxWorkers: null },
    writable: true,
  },
  expired: {
    features: STANDARD_FEATURES,
    includesPremium: false,
    limits: { maxWorkers: null },
    writable: false,
  },
}

const DAY_MS = 86400000

export const getCompany = (companyId) => db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId)

export const expireWorkspaceIfNeeded = (workspace, now = Date.now()) => {
  if (!workspace || !['trial', 'active'].includes(workspace.plan)) return workspace

  const endDate = workspace.plan === 'trial'
    ? workspace.trial_ends_at
    : workspace.current_period_ends_at
  const endTime = Date.parse(endDate || '')
  if (Number.isFinite(endTime) && endTime > now) return workspace

  db.prepare("UPDATE companies SET plan = 'expired' WHERE id = ? AND plan = ?")
    .run(workspace.id, workspace.plan)
  return getCompany(workspace.id)
}

export const getEntitlements = (workspace, now = Date.now()) => {
  const config = PLAN_CONFIG[workspace?.plan]
  if (!config) throw new Error(`Unknown workspace plan: ${String(workspace?.plan)}`)

  const trialEnd = workspace.plan === 'trial' ? Date.parse(workspace.trial_ends_at || '') : NaN
  const trialDaysLeft = Number.isFinite(trialEnd)
    ? Math.max(0, Math.ceil((trialEnd - now) / DAY_MS))
    : 0
  return {
    plan: workspace.plan,
    features: [
      ...config.features,
      ...(config.includesPremium ? PREMIUM_FEATURES : []),
    ],
    limits: { ...config.limits },
    writable: config.writable,
    isExpired: workspace.plan === 'expired',
    trialDaysLeft,
  }
}

export const enforceWorkspacePlan = (request, response, next) => {
  const workspace = expireWorkspaceIfNeeded(getCompany(request.user.company_id))
  if (!workspace) return response.status(403).json({ error: 'Your company workspace is unavailable.' })

  request.workspace = workspace
  request.entitlements = getEntitlements(workspace)

  const isAuthRoute = request.path.startsWith('/api/auth/')
  const isReadOnly = ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
  if (!isAuthRoute && !isReadOnly && !request.entitlements.writable) {
    return response.status(402).json({
      error: 'Your workspace plan has expired. Upgrade to restore write access.',
      code: 'WORKSPACE_EXPIRED',
    })
  }
  next()
}

export const requireFeature = (feature) => (request, response, next) => {
  if (!request.entitlements) return response.status(401).json({ error: 'Authentication required.' })
  if (!request.entitlements.features.includes(feature)) {
    return response.status(403).json({
      error: 'This feature is not available on your current plan.',
      code: 'FEATURE_NOT_INCLUDED',
    })
  }
  next()
}

export const isLimitReached = (entitlements, limitName, usage) => {
  const limit = entitlements.limits[limitName]
  if (!Number.isFinite(usage) || usage < 0) throw new TypeError('Workspace limit usage must be a non-negative number.')
  return limit !== null && limit !== undefined && usage >= limit
}

export const requireLimit = (limitName, getUsage) => (request, response, next) => {
  if (!request.entitlements) return response.status(401).json({ error: 'Authentication required.' })
  const limit = request.entitlements.limits[limitName]
  if (limit === null || limit === undefined) return next()

  const usage = getUsage(request)
  if (isLimitReached(request.entitlements, limitName, usage)) {
    return response.status(402).json({
      error: 'Your workspace has reached the limit for this plan.',
      code: 'PLAN_LIMIT_REACHED',
      limit: limitName,
    })
  }
  next()
}
