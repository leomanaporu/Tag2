import React, { useEffect, useState } from 'react'

export default function InviteAcceptView({ token }) {
  const [invite, setInvite] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ name: '', email: '', password: '' })

  useEffect(() => {
    fetch(`/api/public/invite/${encodeURIComponent(token)}`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'This invite is unavailable.') ; return data })
      .then((data) => setInvite(data))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false))
  }, [token])

  const accept = async (event) => {
    event.preventEvent?.()
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/public/invite/${encodeURIComponent(token)}/accept`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify(form),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not accept this invite.')
      window.location.assign('/')
    } catch (requestError) { setError(requestError.message) }
    finally { setBusy(false) }
  }

  return <main className="auth-wrapper"><section className="card auth-card" style={{ maxWidth: 460 }}>
    <h1>Join your TaskIT workspace</h1>
    {loading && <p>Checking invitation…</p>}
    {!loading && error && <p role="alert" className="form-error">{error}</p>}
    {!loading && invite?.valid && <><p>Welcome to <strong>{invite.companyName}</strong>.</p><form className="stack-md" onSubmit={accept}>
      <label>Full name<input required minLength="2" maxLength="100" autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Email<input type="email" required autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
      <label>Password<input type="password" required minLength="12" maxLength="200" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
      <small className="password-hint">Use 12 or more characters.</small>
      <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>{busy ? 'Creating workspace…' : 'Create workspace & sign in'}</button>
    </form></>}
  </section></main>
}
