export const BASE_MONTHLY_PRICE = 299
export const BILLING_CURRENCY = String(process.env.BILLING_CURRENCY || 'PHP').trim().toUpperCase() || 'PHP'

export const PRICE_OPTIONS = Object.freeze({
  '1m': Object.freeze({ months: 1, discountPercent: 0 }),
  '3m': Object.freeze({ months: 3, discountPercent: 5 }),
  '6m': Object.freeze({ months: 6, discountPercent: 10 }),
  '12m': Object.freeze({ months: 12, discountPercent: 15 }),
})

const currencyFractionDigits = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: BILLING_CURRENCY,
}).resolvedOptions().maximumFractionDigits
const minorUnitScale = 10 ** currencyFractionDigits

export const calculatePrice = (period) => {
  const option = PRICE_OPTIONS[period]
  if (!option) throw new RangeError(`Unsupported subscription period: ${String(period)}`)

  const amountMajor = Math.round(
    BASE_MONTHLY_PRICE * option.months * (1 - option.discountPercent / 100),
  )
  return {
    period,
    months: option.months,
    discountPercent: option.discountPercent,
    currency: BILLING_CURRENCY,
    amountMajor,
    amountMinor: amountMajor * minorUnitScale,
  }
}
