import React, { useCallback, useEffect, useState } from 'react'

export default function CompanyManagement() {
  const [companies, setCompanies] = useState([])
  const [form, setForm] = useState({ companyName: '', adminName: '', adminUsername: '', adminEmail: '' })
  const [inviteForm, setInviteForm] = useState({ companyName: '', note: '', expiryDays: '7' })
  const [invites, setInvites] = useState([])
  const [credentials, setCredentials] = useState(null)
  const [copyNotice, setCopyNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const requestJson = useCallback(async (url, options = {}) => {
    const response = await fetch(url, { ...options, credentials: 'same-origin' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Request failed.')
    return data
  }, [])

  const loadCompanies = useCallback(async () => setCompanies((await requestJson('/api/admin/companies')).companies || []), [requestJson])
  const loadInvites = useCallback(async () => setInvites((await requestJson('/api/admin/company-invites')).invites || []), [requestJson])

  useEffect(() => { Promise.all([loadCompanies(), loadInvites()]).catch((requestError) => setError(requestError.message)) }, [loadCompanies, loadInvites])

  const copyText = async (text) => {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.')
    await navigator.clipboard.writeText(text)
  }

  const createCompany = async (event) => {
    event.preventEvent?.()
    event.preventDefault()
    setBusy(true); setError(''); setCredentials(null)
    try {
      const data = await requestJson('/api/admin/companies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      setCredentials(data)
      setForm({ companyName: '', adminName: '', adminUsername: '', adminEmail: '' })
      await loadCompanies()
    } catch (requestError) { setError(requestError.message) } finally { setBusy(false) }
  }

  const createInvite = async (event) => {
    event.preventEvent?.()
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const data = await requestJson('/api/admin/company-invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(inviteForm) })
      await copyText(data.link)
      setCopyNotice('Partner invite link copied.')
      setInviteForm({ companyName: '', note: '', expiryDays: '7' })
      await loadInvites()
    } catch (requestError) { setError(requestError.message) } finally { setBusy(false) }
  }

  const inviteAction = async (invite, action) => {
    setBusy(true); setError('')
    try {
      const data = await requestJson(`/api/admin/company-invites/${invite.id}/${action}`, { method: 'POST' })
      if (action === 'reissue') { await copyText(data.link); setCopyNotice('Reissued invite link copied.') }
      await loadInvites()
    } catch (requestError) { setError(requestError.message) } finally { setBusy(false) }
  }

  return <div className="stack-md">
    {error && <p role="alert" className="form-error">{error}</p>}
    {copyNotice && <p role="status" className="copy-toast">{copyNotice}</p>}
    <div className="card stack-md">
      <h3>Invite a client</h3>
      <p className="muted">Create a one-time branded Partner workspace link.</p>
      <form className="company-form" onSubmit={createInvite}>
        <label>Company name<input required minLength="2" maxLength="100" value={inviteForm.companyName} onChange={(event) => setInviteForm((value) => ({ ...value, companyName: event.target.value }))} /></label>
        <label>Expiry (days)<input type="number" min="1" max="30" value={inviteForm.expiryDays} onChange={(event) => setInviteForm((value) => ({ ...value, expiryDays: event.target.value }))} /></label>
        <label>Note (optional)<input maxLength="500" value={inviteForm.note} onChange={(event) => setInviteForm((value) => ({ ...value, note: event.target.value }))} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>Create &amp; copy invite</button>
      </form>
      {invites.length > 0 && <div className="stack-sm">{invites.map((invite) => <div className="invite-actions" key={invite.id}><span>{invite.companyName} · {invite.usedAt ? 'used' : invite.revokedAt ? 'revoked' : invite.expiresAt < Date.now() ? 'expired' : 'active'}</span>{!invite.usedAt && !invite.revokedAt && invite.expiresAt >= Date.now() && <><button type="button" className="btn btn-sm" onClick={() => inviteAction(invite, 'revoke')} disabled={busy}>Revoke</button><button type="button" className="btn btn-sm" onClick={() => inviteAction(invite, 'reissue')} disabled={busy}>Re-issue</button></>}</div>)}</div>}
    </div>
    <div className="card stack-md">
      <h3>Client companies</h3>
      <form className="company-form" onSubmit={createCompany}>
        <label>Company name<input required minLength="2" maxLength="100" value={form.companyName} onChange={(event) => setForm((value) => ({ ...value, companyName: event.target.value }))} /></label>
        <label>First admin name<input required minLength="2" maxLength="100" value={form.adminName} onChange={(event) => setForm((value) => ({ ...value, adminName: event.target.value }))} /></label>
        <label>First admin username<input required minLength="3" maxLength="32" pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}" value={form.adminUsername} onChange={(event) => setForm((value) => ({ ...value, adminUsername: event.target.value }))} /></label>
        <label>First admin email<input type="email" required value={form.adminEmail} onChange={(event) => setForm((value) => ({ ...value, adminEmail: event.target.value }))} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>Create company</button>
      </form>
      {credentials && <div className="card stack-sm"><strong>{credentials.company.name} is ready</strong><span>Admin: {credentials.admin.name} ({credentials.admin.email})</span><span>Username: {credentials.admin.username}</span><label>Temporary password<code>{credentials.temporaryPassword}</code></label></div>}
      {companies.map((company) => <div key={company.id}><strong>{company.name}</strong> · {company.active ? 'active' : 'inactive'}</div>)}
    </div>
  </div>
}
