import React, { lazy, Suspense, useState } from 'react'
import { useToast } from '../components/Toast.jsx'

const LazyCompanyManagement = lazy(() => import('./CompanyManagement.jsx'))

export default function SettingsView({ currentUser, settings, auditLogs, onRefresh, companySerial, onCompanySerialChange, workspace, theme, onThemeChange }) {
  const showToast = useToast()
  const [companyName, setCompanyName] = useState(settings.company_name || '')
  const [brandColor, setBrandColor] = useState(settings.brand_color || '#dc2626')
  const [webhookUrl, setWebhookUrl] = useState(settings.webhook_url || '')
  const [totpSetup, setTotpSetup] = useState(null)
  const [totpCode, setTotpCode] = useState('')
  const [serialError, setSerialError] = useState('')
  const [serialBusy, setSerialBusy] = useState(false)
  const [confirmRotation, setConfirmRotation] = useState(false)
  const [copyNotice, setCopyNotice] = useState('')
  const [logoDataUrl, setLogoDataUrl] = useState(workspace?.logo_data_url || '')
  const [supportContactName, setSupportContactName] = useState(workspace?.support_contact_name || '')
  const [supportContactLink, setSupportContactLink] = useState(workspace?.support_contact_link || '')

  const requestJson = async (url, options) => { const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store' }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`); return data }
  const saveSettings = async () => { try { await requestJson('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: companyName, brand_color: brandColor, logo_data_url: logoDataUrl, support_contact_name: supportContactName, support_contact_link: supportContactLink, webhook_url: webhookUrl }) }); showToast('Settings saved!', 'success'); await onRefresh() } catch (error) { showToast(error.message, 'error') } }
  const startTotp = async () => { try { setTotpSetup(await requestJson('/api/auth/2fa/setup', { method: 'POST' })) } catch (error) { showToast(error.message, 'error') } }
  const confirmTotp = async () => { try { await requestJson('/api/auth/2fa/enable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: totpCode }) }); showToast('2FA enabled successfully!', 'success'); setTotpSetup(null); await onRefresh() } catch (error) { showToast(error.message, 'error') } }
  const rotateSerial = async () => { setSerialBusy(true); setSerialError(''); try { const data = await requestJson('/api/company/serial', { method: 'POST' }); onCompanySerialChange(data.serial); setConfirmRotation(false) } catch (error) { setSerialError(error.message) } finally { setSerialBusy(false) } }
  const copyInvite = async () => { try { await navigator.clipboard.writeText(`TaskIT Worker Invite\nApp URL: ${window.location.origin}\nWorkspace registration serial: ${companySerial}\nA Client Admin must approve each worker registration.`); setCopyNotice('Worker invite copied.') } catch (error) { setSerialError(error.message) } }
  const handleLogoFile = (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) { showToast('Choose a PNG, JPEG, WebP or SVG image.', 'error'); return }
    if (file.size > 500000) { showToast('Logo image must be 500 KB or smaller.', 'error'); return }
    const reader = new FileReader()
    reader.onload = () => setLogoDataUrl(String(reader.result || ''))
    reader.readAsDataURL(file)
  }

  return <div className="stack-lg">
    <h2>System Settings & Hardening</h2>
    <section className="card stack-md" aria-labelledby="theme-heading">
      <h3 id="theme-heading">Appearance</h3>
      <p className="muted">Choose a theme for this workspace.</p>
      <div className="segmented-control settings-theme-control" role="group" aria-label="Theme">
        {[['dark', 'Dark'], ['light', 'Light'], ['high-contrast', 'High contrast']].map(([value, label]) => <button type="button" key={value} aria-pressed={theme === value} className={theme === value ? 'selected' : ''} onClick={() => onThemeChange(value)}>{label}</button>)}
      </div>
    </section>
    {currentUser.role === 'superuser' && <Suspense fallback={<div className="card">Loading company management…</div>}><LazyCompanyManagement /></Suspense>}
    <div className="card">
      <h3>Two-Factor Authentication (TOTP)</h3>
      {currentUser.totp_enabled ? <p className="muted">2FA is active on your account.</p> : totpSetup ? <div className="mt-sm"><p>Secret: <code>{totpSetup.secret}</code></p><p className="muted">Enter this secret into your authenticator app.</p><input type="text" inputMode="numeric" placeholder="6-digit code" value={totpCode} onChange={(event) => setTotpCode(event.target.value)} /><button className="btn btn-sm btn-primary mt-sm" onClick={confirmTotp}>Verify & Enable</button></div> : <button className="btn btn-sm btn-primary mt-sm" onClick={startTotp}>Setup Authenticator 2FA</button>}
    </div>
    {currentUser.role === 'superuser' && <>
      <div className="card stack-md">
        <h3>Worker registration serial</h3>
        <p className="muted">Share this serial privately. A company admin must approve each registration.</p>
        {serialError && <p role="alert" className="form-error">{serialError}</p>}
        {copyNotice && <p role="status" className="copy-toast">{copyNotice}</p>}
        {companySerial && <code className="serial-code">{companySerial}</code>}
        <div className="invite-actions">
          <button type="button" className="btn btn-primary" disabled={serialBusy} onClick={() => companySerial ? setConfirmRotation(true) : rotateSerial()}>{serialBusy ? 'Generatingâ€¦' : companySerial ? 'Rotate company serial' : 'Generate company serial'}</button>
          {companySerial && <button type="button" className="btn" onClick={copyInvite}>Copy Worker Invite</button>}
        </div>
      </div>
      <div className="card stack-md">
        <h3>Company Branding & Outgoing Webhooks</h3>
        {workspace?.plan === 'partner' && workspace?.plan_source === 'invited' && <div className="card stack-sm"><strong>Founding partner</strong>
          {workspace.support_contact_name && <p>Contact: {workspace.support_contact_link ? <a href={workspace.support_contact_link} target="_blank" rel="noreferrer">{workspace.support_contact_name}</a> : workspace.support_contact_name}</p>}
        </div>}
        <label>Workspace Logo
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleLogoFile} />
        </label>
        {logoDataUrl && <img src={logoDataUrl} alt="Workspace logo preview" style={{ maxWidth: 180, maxHeight: 68, objectFit: 'contain' }} />}
        <label>Support contact name
          <input type="text" maxLength="100" value={supportContactName} onChange={(event) => setSupportContactName(event.target.value)} />
        </label>
        <label>Support contact link
          <input type="url" maxLength="500" placeholder="https://example.com/support" value={supportContactLink} onChange={(event) => setSupportContactLink(event.target.value)} />
        </label>
        <label>Company Display Name
          <input type="text" value={companyName} onChange={(event) => setCompanyName(event.target.value)} />
        </label>
        <label>Primary Brand Color
          <input type="color" value={brandColor} onChange={(event) => setBrandColor(event.target.value)} />
        </label>
        <label>Webhook URL
          <input type="text" value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://hooks.slack.com/..." />
        </label>
        <div className="row">
          <button className="btn btn-primary" onClick={saveSettings}>Save Settings</button>
        </div>
      </div>
    </>}
    <div className="card">
      <h3>Immutable Audit Log</h3>
      <div className="table-container audit-log-table">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {auditLogs.map((log) => <tr key={log.id}>
              <td>{log.created_at}</td>
              <td>{log.actor_name || 'System'}</td>
              <td><code>{log.action}</code></td>
              <td>{log.target_type} #{log.target_id || '-'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
    {confirmRotation && <div className="modal-overlay" onClick={() => setConfirmRotation(false)}>
      <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="serial-dialog-title" onClick={(event) => event.stopPropagation()}>
        <h3 id="serial-dialog-title">Rotate the workspace serial?</h3>
        <p>The existing serial will immediately stop working for new worker registrations.</p>
        <div className="sudo-actions">
          <button type="button" className="btn" onClick={() => setConfirmRotation(false)} disabled={serialBusy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={rotateSerial} disabled={serialBusy}>{serialBusy ? 'Rotatingâ€¦' : 'Rotate serial'}</button>
        </div>
      </div>
    </div>}
  </div>
}
