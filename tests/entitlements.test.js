import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'taskit-entitlements-'))
process.env.TASKIT_DATABASE_PATH = path.join(temporaryDirectory, 'taskit.sqlite')
const { getEntitlements, PREMIUM_FEATURES, PLAN_CONFIG, requireFeature, requireLimit } = await import('../server/entitlements.js')
const { db } = await import('../server/db.js')

after(async () => {
  db.close()
  await rm(temporaryDirectory, { recursive: true, force: true })
})

const mockResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(body) {
    this.body = body
    return this
  },
})

test('trial workspaces are blocked from configured premium features', () => {
  PREMIUM_FEATURES.push('private_reports')
  try {
    const request = {
      entitlements: getEntitlements({
        plan: 'trial',
        trial_ends_at: new Date(Date.now() + 86400000).toISOString(),
      }),
    }
    const response = mockResponse()
    let continued = false

    requireFeature('private_reports')(request, response, () => { continued = true })

    assert.equal(response.statusCode, 403)
    assert.equal(response.body.code, 'FEATURE_NOT_INCLUDED')
    assert.equal(continued, false)

    const managedRequest = { entitlements: getEntitlements({ plan: 'managed' }) }
    let managedContinued = false
    requireFeature('private_reports')(managedRequest, mockResponse(), () => { managedContinued = true })
    assert.equal(managedContinued, true)
  } finally {
    PREMIUM_FEATURES.pop()
  }
})

test('plan limits are enforced by the server middleware', () => {
  const previousLimit = PLAN_CONFIG.trial.limits.maxWorkers
  PLAN_CONFIG.trial.limits.maxWorkers = 0
  try {
    const request = { entitlements: getEntitlements({ plan: 'trial' }) }
    const response = mockResponse()
    let continued = false

    requireLimit('maxWorkers', () => 0)(request, response, () => { continued = true })

    assert.equal(response.statusCode, 402)
    assert.equal(response.body.code, 'PLAN_LIMIT_REACHED')
    assert.equal(continued, false)
  } finally {
    PLAN_CONFIG.trial.limits.maxWorkers = previousLimit
  }
})
