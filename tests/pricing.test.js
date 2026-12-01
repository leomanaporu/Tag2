import assert from 'node:assert/strict'
import { test } from 'node:test'

process.env.BILLING_CURRENCY = 'PHP'
const { BILLING_CURRENCY, BASE_MONTHLY_PRICE, calculatePrice } = await import('../server/pricing.js')

test('calculates subscription totals in whole currency units and integer minor units', () => {
  assert.equal(BILLING_CURRENCY, 'PHP')
  assert.equal(BASE_MONTHLY_PRICE, 299)

  const expectedPrices = [
    { period: '1m', discountPercent: 0, amountMajor: 299, amountMinor: 29900 },
    { period: '3m', discountPercent: 5, amountMajor: 852, amountMinor: 85200 },
    { period: '6m', discountPercent: 10, amountMajor: 1615, amountMinor: 161500 },
    { period: '12m', discountPercent: 15, amountMajor: 3050, amountMinor: 305000 },
  ]

  for (const expected of expectedPrices) {
    assert.deepEqual(calculatePrice(expected.period), {
      ...expected,
      months: Number.parseInt(expected.period, 10),
      currency: 'PHP',
    })
  }
})

test('rejects unsupported subscription periods', () => {
  assert.throws(() => calculatePrice('2m'), RangeError)
})
