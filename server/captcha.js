const configuredProvider = String(process.env.CAPTCHA_PROVIDER || 'none').trim().toLowerCase()

const providers = {
  none: async () => true,
}

export const verifyCaptcha = async (token, remoteAddress) => {
  const provider = providers[configuredProvider]
  if (!provider) throw new Error(`CAPTCHA provider "${configuredProvider}" is not implemented.`)
  return provider({ token, remoteAddress })
}
