import crypto from 'node:crypto'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export const generateBase32Secret = (bytes = 20) => {
  const buf = crypto.randomBytes(bytes)
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return output
}

const base32Decode = (secret) => {
  const cleaned = secret.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '')
  let bits = 0
  let value = 0
  const bytes = []
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export const generateTOTP = (secret, counterOffset = 0, stepSeconds = 30) => {
  const key = base32Decode(secret)
  const counter = Math.floor(Date.now() / 1000 / stepSeconds) + counterOffset
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = crypto.createHmac('sha1', key).update(buf).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  return String(code % 1_000_000).padStart(6, '0')
}

export const verifyTOTP = (secret, token, window = 1) => {
  if (!secret || !token) return false
  const normalized = String(token).trim()
  if (!/^\d{6}$/.test(normalized)) return false
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = generateTOTP(secret, offset)
    if (crypto.timingSafeEqual(Buffer.from(normalized), Buffer.from(expected))) {
      return true
    }
  }
  return false
}
