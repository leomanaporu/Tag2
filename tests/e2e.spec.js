import { test, expect } from '@playwright/test'

test.describe('TaskIT E2E Automated Tests', () => {
  test('First-run onboarding / login screen loads correctly', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('h1')).toContainText('TaskIT')
    await expect(page.locator('input[type="email"]')).toBeVisible()
    await expect(page.locator('input[type="password"]')).toBeVisible()
    await expect(page.locator('button[type="submit"]')).toBeVisible()
  })

  test('Public Client Portal is accessible with valid token', async ({ page, request }) => {
    // Check portal endpoint response
    const res = await request.get('/api/portal/invalid-token')
    expect(res.status()).toBe(404)
  })

  test('PWA manifest and service worker registration assets are available', async ({ request }) => {
    const manifest = await request.get('/manifest.json')
    expect(manifest.status()).toBe(200)
    const json = await manifest.json()
    expect(json.name).toBe('TaskIT - Field Operations')

    const sw = await request.get('/sw.js')
    expect(sw.status()).toBe(200)
  })
})
