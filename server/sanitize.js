export const escapeHtml = (str) => {
  if (typeof str !== 'string') return String(str ?? '')
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export const sanitizeString = (val, maxLen = 500) => {
  if (val === null || val === undefined) return ''
  return String(val).trim().slice(0, maxLen)
}

export const sanitizeEmail = (email) => {
  if (!email || typeof email !== 'string') return null
  const cleaned = email.trim().toLowerCase()
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
  return emailRegex.test(cleaned) ? cleaned : null
}

export const sanitizeNumber = (val, fallback = 0, min = null, max = null) => {
  const num = Number(val)
  if (isNaN(num)) return fallback
  if (min !== null && num < min) return fallback
  if (max !== null && num > max) return fallback
  return num
}

export const sanitizeDataUrl = (val) => {
  if (!val || typeof val !== 'string') return ''
  // Only permit valid image data URLs (png, jpeg, webp, svg)
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(val.trim())) {
    return val.trim()
  }
  return ''
}

export const sanitizeHttpLink = (value, maxLen = 500) => {
  const link = sanitizeString(value, maxLen)
  if (!link) return ''
  try {
    const url = new URL(link)
    if (!['http:', 'https:'].includes(url.protocol)) return ''
    return url.toString()
  } catch {
    return ''
  }
}
