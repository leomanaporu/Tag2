import React, { useCallback, useState, useEffect, useRef } from 'react'

const STATUSES = ['Draft', 'Unassigned', 'Scheduled', 'En Route', 'In Progress', 'On Hold', 'Pending Review', 'Completed']
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']

export default function App() {
  const [currentUser, setCurrentUser] = useState(null)
  const [settings, setSettings] = useState({})
  const [activeTab, setActiveTab] = useState('tasks')
  const [theme, setTheme] = useState(localStorage.getItem('taskit_theme') || 'dark')
  
  // Data States
  const [tasks, setTasks] = useState([])
  const [selectedTask, setSelectedTask] = useState(null)
  const [customers, setCustomers] = useState([])
  const [inventory, setInventory] = useState([])
  const [quotes, setQuotes] = useState([])
  const [users, setUsers] = useState([])
  const [workerRequests, setWorkerRequests] = useState([])
  const [passwordRequests, setPasswordRequests] = useState([])
  const [notifications, setNotifications] = useState([])
  const [kpis, setKpis] = useState(null)
  const [productivity, setProductivity] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  
  // Search modal (Ctrl+K)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState({ tasks: [], customers: [], users: [] })
  
  // Modals & form state
  const [showNewTaskModal, setShowNewTaskModal] = useState(false)
  const [showNewCustomerModal, setShowNewCustomerModal] = useState(false)
  const [showNewQuoteModal, setShowNewQuoteModal] = useState(false)
  const [showNewUserModal, setShowNewUserModal] = useState(false)
  const [showNewInventoryModal, setShowNewInventoryModal] = useState(false)
  
  // Auth Form
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authTotp, setAuthTotp] = useState('')
  const [needsTotp, setNeedsTotp] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authMode, setAuthMode] = useState('login')
  const [registrationName, setRegistrationName] = useState('')
  const [companySerial, setCompanySerial] = useState('')
  const [superuserVerified, setSuperuserVerified] = useState(false)
  const [reauthPassword, setReauthPassword] = useState('')
  const [passwordChangeForm, setPasswordChangeForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [passwordChangeError, setPasswordChangeError] = useState('')
  const [generatedCompanySerial, setGeneratedCompanySerial] = useState('')

  // Offline banner
  const [isOnline, setIsOnline] = useState(navigator.onLine)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('taskit_theme', theme)
  }, [theme])

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Ctrl+K Global Search
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Fetch initial profile
  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) {
          setCurrentUser(data.user)
          setSettings(data.settings || {})
          setSuperuserVerified(data.user.role !== 'superuser' || !data.superuserReauthRequired)
        }
      })
      .catch(() => {})
  }, [])

  // Fetch main entities whenever user changes or tab changes
  const refreshData = useCallback(() => {
    if (!currentUser) return
    if (currentUser.must_change_password || (currentUser.role === 'superuser' && !superuserVerified)) return
    fetch('/api/tasks').then((r) => r.json()).then((d) => setTasks(d.tasks || []))
    fetch('/api/customers').then((r) => r.json()).then((d) => setCustomers(d.customers || []))
    fetch('/api/inventory').then((r) => r.json()).then((d) => setInventory(d.items || []))
    fetch('/api/quotes').then((r) => r.json()).then((d) => setQuotes(d.quotes || []))
    fetch('/api/users').then((r) => r.json()).then((d) => setUsers(d.users || []))
    fetch('/api/notifications').then((r) => r.json()).then((d) => setNotifications(d.notifications || []))
    fetch('/api/analytics/dashboard').then((r) => r.json()).then((d) => {
      setKpis(d.kpis)
      setProductivity(d.productivity || [])
    })
    if (['superuser', 'admin'].includes(currentUser.role)) {
      fetch('/api/audit-log').then((r) => r.json()).then((d) => setAuditLogs(d.logs || []))
    }
    if (currentUser.role === 'admin') {
      fetch('/api/admin/worker-requests').then((r) => r.json()).then((d) => setWorkerRequests(d.requests || []))
      fetch('/api/admin/password-reset-requests').then((r) => r.json()).then((d) => setPasswordRequests(d.requests || []))
    }
  }, [currentUser, superuserVerified])

  useEffect(() => {
    refreshData()
  }, [refreshData])

  // Instant Search Handler
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults({ tasks: [], customers: [], users: [] })
      return
    }
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(searchQuery)}`)
        .then((r) => r.json())
        .then((d) => setSearchResults(d))
    }, 200)
    return () => clearTimeout(timer)
  }, [searchQuery])

  const handleLogin = async (e) => {
    e.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail, password: authPassword, totpCode: authTotp }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Login failed')
      if (data.requires2FA) {
        setNeedsTotp(true)
        return
      }
      setCurrentUser(data.user)
      setSettings(data.settings || {})
      setSuperuserVerified(data.user.role !== 'superuser')
      setNeedsTotp(false)
      setAuthEmail('')
      setAuthPassword('')
      setAuthTotp('')
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleRegistration = async (event) => {
    event.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: registrationName,
          email: authEmail,
          password: authPassword,
          companySerial,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Registration failed.')
      setAuthNotice(data.message)
      setAuthPassword('')
      setCompanySerial('')
      setRegistrationName('')
      setAuthMode('login')
    } catch (error) {
      setAuthError(error.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handlePasswordResetRequest = async (event) => {
    event.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/password-reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not submit the request.')
      setAuthNotice(data.message)
      setAuthMode('login')
    } catch (error) {
      setAuthError(error.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleSuperuserReauth = async (event) => {
    event.preventDefault()
    setAuthError('')
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/reauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: reauthPassword }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Password confirmation failed.')
      setSuperuserVerified(true)
      setReauthPassword('')
    } catch (error) {
      setAuthError(error.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handlePasswordChange = async (event) => {
    event.preventDefault()
    setPasswordChangeError('')
    if (passwordChangeForm.newPassword !== passwordChangeForm.confirmPassword) {
      setPasswordChangeError('The new passwords do not match.')
      return
    }
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(passwordChangeForm),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not change the password.')
      setCurrentUser((current) => ({ ...current, must_change_password: false }))
      setPasswordChangeForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setSuperuserVerified(currentUser.role !== 'superuser')
    } catch (error) {
      setPasswordChangeError(error.message)
    }
  }

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' })
    setCurrentUser(null)
    setSelectedTask(null)
    setSuperuserVerified(false)
    setAuthMode('login')
    setWorkerRequests([])
    setPasswordRequests([])
    setGeneratedCompanySerial('')
    setReauthPassword('')
  }

  const openTaskDetail = async (id) => {
    const res = await fetch(`/api/tasks/${id}`)
    if (res.ok) {
      const d = await res.json()
      setSelectedTask(d.task)
    }
  }

  // --- RENDER LOGIN IF NOT LOGGED IN ---
  if (!currentUser) {
    const authSubmit = authMode === 'register'
      ? handleRegistration
      : authMode === 'forgot'
        ? handlePasswordResetRequest
        : handleLogin
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: 20 }}>
        <div className="card" style={{ maxWidth: 420, width: '100%', padding: 32 }}>
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <h1 style={{ color: 'var(--brand-color)', margin: 0, fontSize: '2rem' }}>TaskIT</h1>
            <p style={{ color: 'var(--text-muted)' }}>Field Service & Operations</p>
          </div>
          {authError && <div style={{ color: '#ef4444', marginBottom: 16, fontSize: '0.9rem' }}>{authError}</div>}
          {authNotice && <div style={{ color: '#10b981', marginBottom: 16, fontSize: '0.9rem' }} role="status">{authNotice}</div>}
          <h2 style={{ margin: '0 0 16px' }}>
            {authMode === 'register' ? 'Request a worker account' : authMode === 'forgot' ? 'Forgot password' : 'Sign in'}
          </h2>
          <form onSubmit={authSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {authMode === 'register' && (
              <div>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Full name</label>
                <input type="text" required minLength="2" maxLength="100" value={registrationName} onChange={(event) => setRegistrationName(event.target.value)} style={{ width: '100%', padding: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, marginTop: 4 }} />
              </div>
            )}
            <div>
              <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Email Address</label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                autoComplete="username"
                style={{ width: '100%', padding: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, marginTop: 4 }}
              />
            </div>
            {authMode !== 'forgot' && (
              <div>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Password</label>
                <input
                  type="password"
                  required
                  minLength={authMode === 'register' ? 12 : undefined}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                  style={{ width: '100%', padding: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, marginTop: 4 }}
                />
              </div>
            )}
            {authMode === 'register' && (
              <div>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Input Company Serial</label>
                <input type="text" required value={companySerial} onChange={(event) => setCompanySerial(event.target.value)} autoComplete="off" style={{ width: '100%', padding: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, marginTop: 4 }} />
              </div>
            )}
            {needsTotp && authMode === 'login' && (
              <div>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>2FA / Authenticator Code</label>
                <input
                  type="text"
                  placeholder="6-digit code"
                  value={authTotp}
                  onChange={(e) => setAuthTotp(e.target.value)}
                  style={{ width: '100%', padding: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, marginTop: 4 }}
                />
              </div>
            )}
            <button type="submit" disabled={authBusy} className="btn btn-primary" style={{ justifyContent: 'center', marginTop: 8 }}>
              {authBusy ? 'Please wait…' : authMode === 'register' ? 'Request account' : authMode === 'forgot' ? 'Request password help' : needsTotp ? 'Verify 2FA' : 'Sign In'}
            </button>
          </form>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 16, fontSize: '0.85rem' }}>
            {authMode !== 'login'
              ? <button type="button" className="btn btn-sm" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice('') }}>Back to sign in</button>
              : <>
                  <button type="button" className="btn btn-sm" onClick={() => { setAuthMode('register'); setAuthError(''); setAuthNotice('') }}>Create worker account</button>
                  <button type="button" className="btn btn-sm" onClick={() => { setAuthMode('forgot'); setAuthError(''); setAuthNotice('') }}>Forgot password?</button>
                </>}
          </div>
          {authMode === 'register' && <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginBottom: 0 }}>A company admin must approve worker registrations before sign-in.</p>}
          {authMode === 'forgot' && <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginBottom: 0 }}>An admin can review worker/admin requests and issue a temporary password. Superuser recovery is owner-only.</p>}
        </div>
      </div>
    )
  }

  if (currentUser.must_change_password) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: 20 }}>
        <form className="card" onSubmit={handlePasswordChange} style={{ maxWidth: 420, width: '100%', padding: 32, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 style={{ margin: 0 }}>Choose a new password</h2>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>Your administrator issued a temporary password. Replace it to continue.</p>
          {passwordChangeError && <div style={{ color: '#ef4444' }} role="alert">{passwordChangeError}</div>}
          <input type="password" autoComplete="current-password" placeholder="Temporary password" minLength="12" required value={passwordChangeForm.currentPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, currentPassword: event.target.value }))} />
          <input type="password" autoComplete="new-password" placeholder="New password (at least 12 characters)" minLength="12" required value={passwordChangeForm.newPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, newPassword: event.target.value }))} />
          <input type="password" autoComplete="new-password" placeholder="Confirm new password" minLength="12" required value={passwordChangeForm.confirmPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, confirmPassword: event.target.value }))} />
          <button type="submit" className="btn btn-primary">Change password</button>
          <button type="button" className="btn" onClick={handleLogout}>Log out</button>
        </form>
      </div>
    )
  }

  if (currentUser.role === 'superuser' && !superuserVerified) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: 20 }}>
        <form className="card" onSubmit={handleSuperuserReauth} style={{ maxWidth: 420, width: '100%', padding: 32, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 style={{ margin: 0 }}>Confirm superuser access</h2>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>Enter the superuser entrance password before opening superuser controls.</p>
          {authError && <div style={{ color: '#ef4444' }} role="alert">{authError}</div>}
          <input type="password" autoComplete="current-password" required value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} />
          <button type="submit" disabled={authBusy} className="btn btn-primary">{authBusy ? 'Please wait…' : 'Continue'}</button>
          <button type="button" className="btn" onClick={handleLogout}>Log out</button>
        </form>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Top Navbar */}
      <header style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border-color)', padding: '12px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: 'var(--brand-color)', fontWeight: 800, fontSize: '1.25rem' }}>{settings.company_name || 'TaskIT'}</span>
            {!isOnline && <span className="badge badge-urgent">Offline Mode</span>}
          </div>
          <button className="btn btn-sm" onClick={() => setSearchOpen(true)} style={{ color: 'var(--text-muted)', gap: 8 }}>
            <span>🔍 Search (Ctrl+K)</span>
          </button>
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {/* Notifications bell */}
          <div style={{ position: 'relative' }}>
            <button className="btn btn-sm" onClick={() => {
              fetch('/api/notifications/read-all', { method: 'POST' })
              setNotifications(notifications.map((n) => ({ ...n, is_read: 1 })))
            }}>
              🔔 {notifications.filter((n) => !n.is_read).length > 0 && (
                <span style={{ background: 'var(--brand-color)', color: '#fff', borderRadius: 99, padding: '1px 5px', fontSize: '0.7rem' }}>
                  {notifications.filter((n) => !n.is_read).length}
                </span>
              )}
            </button>
          </div>

          {/* Theme Switcher */}
          <select value={theme} onChange={(e) => setTheme(e.target.value)} style={{ padding: '4px 8px', borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}>
            <option value="dark">🌙 Dark</option>
            <option value="light">☀️ Light</option>
            <option value="high-contrast">⚡ High Contrast</option>
          </select>

          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            {currentUser.name} ({currentUser.role})
          </span>
          <button className="btn btn-sm" onClick={handleLogout}>Log Out</button>
        </div>
      </header>

      {/* Main Tabs Navigation */}
      <nav style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border-color)', padding: '0 24px', display: 'flex', gap: 16 }}>
        {['dashboard', 'tasks', 'inventory', 'team', 'settings', 'reports', 'help'].map((tab) => (
          <button
            key={tab}
            onClick={() => { setActiveTab(tab); setSelectedTask(null) }}
            style={{
              padding: '12px 6px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === tab ? '2px solid var(--brand-color)' : '2px solid transparent',
              color: activeTab === tab ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: activeTab === tab ? 600 : 400,
              cursor: 'pointer',
              textTransform: 'capitalize',
              marginLeft: tab === 'reports' ? 'auto' : 0,
            }}
          >
            {tab === 'inventory' ? 'Expenses' : tab === 'reports' ? 'Reports' : tab === 'help' ? 'Help' : tab}
          </button>
        ))}
      </nav>

      {/* Workspace Area */}
      <main style={{ flex: 1, padding: 24, maxWidth: 1400, margin: '0 auto', width: '100%' }}>
        {/* TAB 1: EXECUTIVE DASHBOARD */}
        {activeTab === 'dashboard' && kpis && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            <div className="grid-cols-4">
              <div className="card">
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Active Open Jobs</div>
                <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>{kpis.openTasks}</div>
              </div>
              <div className="card">
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Overdue Tasks</div>
                <div style={{ fontSize: '2rem', fontWeight: 700, color: '#ef4444', marginTop: 4 }}>{kpis.overdueTasks}</div>
              </div>
              <div className="card">
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Today Completions</div>
                <div style={{ fontSize: '2rem', fontWeight: 700, color: '#10b981', marginTop: 4 }}>{kpis.todayCompletions}</div>
              </div>
              <div className="card">
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Month Revenue</div>
                <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>${Number(kpis.monthlyRevenue).toFixed(2)}</div>
              </div>
            </div>

            <div className="card">
              <h3>Worker Productivity & Throughput</h3>
              <div className="table-container" style={{ marginTop: 12 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Worker</th>
                      <th>Total Assigned</th>
                      <th>Completed</th>
                      <th>Est. Total Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productivity.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.name}</strong></td>
                        <td>{p.total_tasks}</td>
                        <td>{p.completed_tasks}</td>
                        <td>{(p.estimated_minutes / 60).toFixed(1)} hrs</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card" style={{ display: 'flex', gap: 12 }}>
              <a href="/api/export/tasks" className="btn btn-sm" download>📥 Export Tasks (CSV)</a>
              <a href="/api/export/customers" className="btn btn-sm" download>📥 Export Customers (CSV)</a>
              <a href="/api/export/time_logs" className="btn btn-sm" download>📥 Export Time Logs (CSV)</a>
            </div>
          </div>
        )}

        {/* TAB 2: TASKS */}
        {activeTab === 'tasks' && !selectedTask && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2>Field Tasks & Work Orders</h2>
              <button className="btn btn-primary" onClick={() => setShowNewTaskModal(true)}>+ New Task</button>
            </div>
            
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Date</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Customer & Location</th>
                    <th>Fee</th>
                    <th>Checklist</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t.id}>
                      <td>#{t.id}</td>
                      <td>{t.date}</td>
                      <td>
                        <span className={`badge badge-${t.priority.toLowerCase()}`}>{t.priority}</span>
                      </td>
                      <td>
                        <span className={`status-badge status-${t.status.toLowerCase().replace(/\s+/g, '-')}`}>{t.status}</span>
                      </td>
                      <td>
                        <strong>{t.customer}</strong>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{t.location}</div>
                      </td>
                      <td>${Number(t.fee).toFixed(2)}</td>
                      <td>{t.checklist_total > 0 ? `${t.checklist_done}/${t.checklist_total}` : '-'}</td>
                      <td>
                        <button className="btn btn-sm" onClick={() => openTaskDetail(t.id)}>Open Job</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TASK DETAILS MODAL / VIEW */}
        {selectedTask && (
          <TaskDetailView
            task={selectedTask}
            currentUser={currentUser}
            onBack={() => { setSelectedTask(null); refreshData() }}
            onRefresh={() => openTaskDetail(selectedTask.id)}
          />
        )}

        {/* TAB 3: EQUIPMENT EXPENSES */}
        {activeTab === 'inventory' && (
          <InventoryView items={inventory} onRefresh={refreshData} onNewItem={() => setShowNewInventoryModal(true)} />
        )}

        {/* TAB 4: TEAM */}
        {activeTab === 'team' && (
          <TeamView
            users={users}
            currentUser={currentUser}
            workerRequests={workerRequests}
            passwordRequests={passwordRequests}
            onRefresh={refreshData}
            onNewUser={() => setShowNewUserModal(true)}
          />
        )}

        {/* TAB 5: SETTINGS & OPERATIONS */}
        {activeTab === 'settings' && (
          <SettingsView
            currentUser={currentUser}
            settings={settings}
            auditLogs={auditLogs}
            onRefresh={refreshData}
            companySerial={generatedCompanySerial}
            onCompanySerialChange={setGeneratedCompanySerial}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsView
            kpis={kpis}
            productivity={productivity}
            canExport={['superuser', 'admin'].includes(currentUser.role)}
          />
        )}

        {activeTab === 'help' && <HelpView />}
      </main>

      {/* Global Search Modal (Ctrl+K) */}
      {searchOpen && (
        <div className="modal-overlay" onClick={() => setSearchOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              type="text"
              placeholder="Search tasks, clients, addresses, workers..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: '100%', padding: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, fontSize: '1.1rem' }}
            />
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {searchResults.tasks.length > 0 && (
                <div>
                  <h4 style={{ color: 'var(--text-muted)' }}>Tasks</h4>
                  {searchResults.tasks.map((t) => (
                    <div key={t.id} style={{ padding: 8, cursor: 'pointer', borderBottom: '1px solid var(--border-color)' }} onClick={() => { setSearchOpen(false); openTaskDetail(t.id) }}>
                      <strong>#{t.id} {t.customer}</strong> - {t.location} ({t.status})
                    </div>
                  ))}
                </div>
              )}
              {searchResults.customers.length > 0 && (
                <div>
                  <h4 style={{ color: 'var(--text-muted)' }}>Customers</h4>
                  {searchResults.customers.map((c) => (
                    <div key={c.id} style={{ padding: 8, borderBottom: '1px solid var(--border-color)' }}>
                      <strong>{c.name}</strong> - {c.email || c.phone || 'No direct contact'}
                    </div>
                  ))}
                </div>
              )}
              {searchResults.users.length > 0 && (
                <div>
                  <h4 style={{ color: 'var(--text-muted)' }}>Team Members</h4>
                  {searchResults.users.map((u) => (
                    <div key={u.id} style={{ padding: 8, borderBottom: '1px solid var(--border-color)' }}>
                      <strong>{u.name}</strong> ({u.role}) - {u.email}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Task Modal */}
      {showNewTaskModal && (
        <NewTaskModal
          users={users}
          customers={customers}
          onClose={() => setShowNewTaskModal(false)}
          onCreated={() => { setShowNewTaskModal(false); refreshData() }}
        />
      )}

      {/* New Customer Modal */}
      {showNewCustomerModal && (
        <NewCustomerModal
          onClose={() => setShowNewCustomerModal(false)}
          onCreated={() => { setShowNewCustomerModal(false); refreshData() }}
        />
      )}

      {/* New Inventory Modal */}
      {showNewInventoryModal && (
        <NewInventoryModal
          onClose={() => setShowNewInventoryModal(false)}
          onCreated={() => { setShowNewInventoryModal(false); refreshData() }}
        />
      )}

      {/* New Quote Modal */}
      {showNewQuoteModal && (
        <NewQuoteModal
          customers={customers}
          onClose={() => setShowNewQuoteModal(false)}
          onCreated={() => { setShowNewQuoteModal(false); refreshData() }}
        />
      )}

      {/* New User Modal */}
      {showNewUserModal && (
        <NewUserModal
          currentUser={currentUser}
          onClose={() => setShowNewUserModal(false)}
          onCreated={() => { setShowNewUserModal(false); refreshData() }}
        />
      )}
    </div>
  )
}

// --- SUBVIEWS & COMPONENTS ---

function ReportsView({ kpis, productivity, canExport }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <h2>Reports</h2>
      {kpis ? (
        <div className="grid-cols-4">
          <div className="card">
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Active Open Jobs</div>
            <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>{kpis.openTasks}</div>
          </div>
          <div className="card">
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Overdue Tasks</div>
            <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>{kpis.overdueTasks}</div>
          </div>
          <div className="card">
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Today Completions</div>
            <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>{kpis.todayCompletions}</div>
          </div>
          <div className="card">
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Month Revenue</div>
            <div style={{ fontSize: '2rem', fontWeight: 700, marginTop: 4 }}>${Number(kpis.monthlyRevenue).toFixed(2)}</div>
          </div>
        </div>
      ) : (
        <p style={{ color: 'var(--text-muted)' }}>Loading report data...</p>
      )}

      <div className="card">
        <h3>Worker Productivity</h3>
        <div className="table-container" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr><th>Worker</th><th>Total Assigned</th><th>Completed</th><th>Estimated Hours</th></tr>
            </thead>
            <tbody>
              {productivity.map((worker) => (
                <tr key={worker.id}>
                  <td><strong>{worker.name}</strong></td>
                  <td>{worker.total_tasks}</td>
                  <td>{worker.completed_tasks}</td>
                  <td>{(worker.estimated_minutes / 60).toFixed(1)} hrs</td>
                </tr>
              ))}
              {productivity.length === 0 && <tr><td colSpan="4">No productivity data available.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {canExport && (
        <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <a href="/api/export/tasks" className="btn btn-sm" download>Export Tasks (CSV)</a>
          <a href="/api/export/customers" className="btn btn-sm" download>Export Customers (CSV)</a>
          <a href="/api/export/time_logs" className="btn btn-sm" download>Export Time Logs (CSV)</a>
        </div>
      )}
    </div>
  )
}

function HelpView() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h2>Help</h2>
      <div className="grid-cols-4">
        <div className="card">
          <h3>Manage jobs</h3>
          <p>Create and track work orders from <strong>Tasks</strong>. Open a job to update its status, checklist, time, and work details.</p>
        </div>
        <div className="card">
          <h3>Track equipment expenses</h3>
          <p>Use <strong>Expenses</strong> to add equipment purchases and see quantities and cost totals.</p>
        </div>
        <div className="card">
          <h3>Manage your team</h3>
          <p>Use <strong>Team</strong> to manage team members and review account requests, based on your permissions.</p>
        </div>
        <div className="card">
          <h3>Search quickly</h3>
          <p>Press <strong>Ctrl+K</strong> or <strong>⌘K</strong> to search tasks, customers, addresses, and workers.</p>
        </div>
      </div>
    </div>
  )
}

function TaskDetailView({ task, currentUser, onBack, onRefresh }) {
  const [newChecklist, setNewChecklist] = useState('')
  const [activeTimer, setActiveTimer] = useState(task.time_logs?.find((l) => !l.ended_at))
  const [signerName, setSignerName] = useState('')
  const [signatureUrl, setSignatureUrl] = useState('')
  const [partName, setPartName] = useState('')
  const [partQty, setPartQty] = useState(1)
  const [partPrice, setPartPrice] = useState(0)

  // Status transitions
  const updateStatus = async (status) => {
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    const d = await res.json()
    if (!res.ok) alert(d.error || 'Failed to update')
    else onRefresh()
  }

  const cancelJob = () => {
    if (window.confirm(`Cancel job #${task.id} for ${task.customer}?`)) {
      updateStatus('Cancelled')
    }
  }

  // SOP Checklist
  const addChecklistItem = async () => {
    if (!newChecklist.trim()) return
    await fetch(`/api/tasks/${task.id}/checklists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newChecklist }),
    })
    setNewChecklist('')
    onRefresh()
  }

  const toggleChecklist = async (itemId, completed) => {
    await fetch(`/api/tasks/${task.id}/checklists/${itemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: !completed }),
    })
    onRefresh()
  }

  // Clock In / Out
  const clockIn = async () => {
    const res = await fetch(`/api/tasks/${task.id}/clock-in`, { method: 'POST' })
    if (res.ok) onRefresh()
  }
  const clockOut = async () => {
    const res = await fetch(`/api/tasks/${task.id}/clock-out`, { method: 'POST' })
    if (res.ok) onRefresh()
  }

  // GPS Check-in
  const captureGps = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(async (pos) => {
        await fetch(`/api/tasks/${task.id}/checkin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        })
        alert('GPS Coordinates logged!')
        onRefresh()
      })
    }
  }

  // Camera / Photo Upload
  const handlePhotoUpload = (e, kind = 'after') => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      await fetch(`/api/tasks/${task.id}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, data_url: reader.result, caption: file.name }),
      })
      onRefresh()
    }
    reader.readAsDataURL(file)
  }

  // Add Part
  const addPart = async () => {
    if (!partName) return
    await fetch(`/api/tasks/${task.id}/parts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_name: partName, quantity: partQty, unit_price: partPrice }),
    })
    setPartName('')
    onRefresh()
  }

  // Digital Signature
  const saveSignature = async () => {
    if (!signerName) return alert('Please enter customer signer name')
    // Generate simple data SVG signature if canvas not present
    const canvas = document.getElementById('sig-canvas')
    const dataUrl = canvas ? canvas.toDataURL() : 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text y="35" font-family="cursive" font-size="24">' + encodeURIComponent(signerName) + '</text></svg>'
    await fetch(`/api/tasks/${task.id}/signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature_data: dataUrl, signed_by: signerName }),
    })
    alert('Signature captured!')
    onRefresh()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button className="btn" onClick={onBack}>← Back to Task List</button>
        <div style={{ display: 'flex', gap: 8 }}>
          <a href={`/api/tasks/${task.id}/invoice`} target="_blank" rel="noreferrer" className="btn btn-sm">🖨️ Print Work Order / Invoice</a>
          <button className="btn btn-sm" onClick={captureGps}>📍 GPS Check-In</button>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h2>Job #{task.id}: {task.customer}</h2>
          <p style={{ color: 'var(--text-muted)' }}>{task.location}</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
            <span className={`badge badge-${task.priority.toLowerCase()}`}>{task.priority}</span>
            <span className={`status-badge status-${task.status.toLowerCase().replace(/\s+/g, '-')}`}>{task.status}</span>
            <span>Fee: ${Number(task.fee).toFixed(2)}</span>
            <span>Assignee: {task.assignee?.name || 'Unassigned'}</span>
          </div>
        </div>

        {/* Granular Status Transition Controls */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxWidth: 450 }}>
          {STATUSES.map((st) => (
            <button
              key={st}
              className={`btn btn-sm ${task.status === st ? 'btn-primary' : ''}`}
              onClick={() => updateStatus(st)}
            >
              {st}
            </button>
          ))}
          {!['Completed', 'Cancelled'].includes(task.status) && (
            <button className="btn btn-sm" onClick={cancelJob}>Cancel Job</button>
          )}
        </div>
      </div>

      {/* Grid: Checklists + Time Clock */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
        {/* SOP Checklists */}
        <div className="card">
          <h3>SOP Checklist (Must be complete to close)</h3>
          <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
            <input
              type="text"
              placeholder="Add SOP step..."
              value={newChecklist}
              onChange={(e) => setNewChecklist(e.target.value)}
              style={{ flex: 1, padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}
            />
            <button className="btn btn-primary btn-sm" onClick={addChecklistItem}>Add</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {task.checklists?.map((item) => (
              <label key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(item.completed)}
                  onChange={() => toggleChecklist(item.id, item.completed)}
                />
                <span style={{ textDecoration: item.completed ? 'line-through' : 'none', color: item.completed ? 'var(--text-muted)' : 'inherit' }}>
                  {item.title}
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* Time Tracking (Clock-in / Clock-out) */}
        <div className="card">
          <h3>Time Tracking</h3>
          <div style={{ margin: '12px 0' }}>
            {activeTimer ? (
              <button className="btn btn-sm" style={{ background: '#ef4444', color: '#fff' }} onClick={clockOut}>
                ⏹️ Clock Out (Started: {new Date(activeTimer.started_at).toLocaleTimeString()})
              </button>
            ) : (
              <button className="btn btn-sm btn-primary" onClick={clockIn}>
                ▶️ Clock In (Start Labor Timer)
              </button>
            )}
          </div>
          <div style={{ maxHeight: 150, overflowY: 'auto' }}>
            {task.time_logs?.map((tl) => (
              <div key={tl.id} style={{ fontSize: '0.85rem', borderBottom: '1px solid var(--border-color)', padding: '4px 0' }}>
                <strong>{tl.user_name || 'Worker'}</strong>: {tl.duration_seconds ? `${Math.round(tl.duration_seconds / 60)} mins` : 'In progress...'}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Grid: Parts Used & Photos */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
        {/* Parts / Materials Consumed */}
        <div className="card">
          <h3>Parts & Materials Used</h3>
          <div style={{ display: 'flex', gap: 6, margin: '12px 0' }}>
            <input type="text" placeholder="Item name" value={partName} onChange={(e) => setPartName(e.target.value)} style={{ flex: 2, padding: 6, borderRadius: 4, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
            <input type="number" placeholder="Qty" value={partQty} onChange={(e) => setPartQty(Number(e.target.value))} style={{ width: 60, padding: 6, borderRadius: 4, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
            <input type="number" placeholder="$ Price" value={partPrice} onChange={(e) => setPartPrice(Number(e.target.value))} style={{ width: 80, padding: 6, borderRadius: 4, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
            <button className="btn btn-sm btn-primary" onClick={addPart}>Add</button>
          </div>
          <div>
            {task.parts?.map((p) => (
              <div key={p.id} style={{ fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span>{p.quantity}x {p.item_name}</span>
                <span>${(p.quantity * p.unit_price).toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Before & After Photos / Receipts */}
        <div className="card">
          <h3>Job Proof Photos & Receipts</h3>
          <div style={{ display: 'flex', gap: 10, margin: '12px 0' }}>
            <label className="btn btn-sm">
              📷 Before Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => handlePhotoUpload(e, 'before')} />
            </label>
            <label className="btn btn-sm">
              📷 After Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => handlePhotoUpload(e, 'after')} />
            </label>
            <label className="btn btn-sm">
              🧾 Receipt <input type="file" accept="image/*" hidden onChange={(e) => handlePhotoUpload(e, 'receipt')} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 8 }}>
            {task.photos?.map((ph) => (
              <div key={ph.id} style={{ position: 'relative' }}>
                <img src={ph.data_url} alt="Job photo" style={{ height: 80, width: 80, objectFit: 'cover', borderRadius: 4 }} />
                <span style={{ fontSize: '0.7rem', display: 'block', textAlign: 'center', textTransform: 'capitalize' }}>{ph.kind}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Customer Sign-off & Magic Portal Link */}
      <div className="card">
        <h3>Customer Sign-Off & Public Magic Link</h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          Public Read-Only Portal URL: <a href={`/api/portal/${task.portal_token}`} target="_blank" rel="noreferrer" style={{ color: 'var(--brand-color)' }}>/api/portal/{task.portal_token}</a>
        </p>
        {task.signed_by ? (
          <div>
            <p><strong>Signed by:</strong> {task.signed_by} at {task.signed_at}</p>
            {task.signature_data && <img src={task.signature_data} height="60" alt="Signature" />}
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
            <input
              type="text"
              placeholder="Signer Full Name"
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}
            />
            <button className="btn btn-sm btn-primary" onClick={saveSignature}>Capture Digital Signature</button>
          </div>
        )}
      </div>
    </div>
  )
}

function DispatchView({ tasks, users, onOpenTask }) {
  const [filterSkill, setFilterSkill] = useState('')
  const [workload, setWorkload] = useState([])

  useEffect(() => {
    fetch('/api/dispatch/workload').then((r) => r.json()).then((d) => setWorkload(d.workload || []))
  }, [])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <h2>Scheduling & Dispatch Board</h2>
      <div className="grid-cols-4">
        {workload.map((w) => (
          <div key={w.user_id} className="card">
            <h4>{w.name}</h4>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Skills: {w.skills?.join(', ') || 'General'}
            </div>
            <div style={{ marginTop: 8 }}>
              <strong>{w.active_tasks}</strong> active jobs ({(w.scheduled_minutes / 60).toFixed(1)} hrs)
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>Scheduled Timeline & Double-Booking Watch</h3>
        <div className="table-container" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Task</th>
                <th>Customer</th>
                <th>Assignee</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td>{t.date}</td>
                  <td>#{t.id}</td>
                  <td>{t.customer}</td>
                  <td>{t.assignee?.name || 'Unassigned'}</td>
                  <td><span className={`status-badge status-${t.status.toLowerCase().replace(/\s+/g, '-')}`}>{t.status}</span></td>
                  <td><button className="btn btn-sm" onClick={() => onOpenTask(t.id)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function CrmView({ customers, onRefresh, onNewCustomer }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Customer Directory & Sites</h2>
        <button className="btn btn-primary" onClick={onNewCustomer}>+ New Customer</button>
      </div>
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Contact</th>
              <th>Billing Address</th>
              <th>Service Sites</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong></td>
                <td>{c.email || c.phone || 'N/A'}</td>
                <td>{c.billing_address || 'N/A'}</td>
                <td>{c.sites?.length || 0} locations</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function InventoryView({ items, onRefresh, onNewItem }) {
  const updateStock = async (id, quantity) => {
    await fetch(`/api/inventory/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity }),
    })
    onRefresh()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Equipment Expenses</h2>
        <button className="btn btn-primary" onClick={onNewItem}>+ Add Equipment Expense</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(180px, 1fr))', gap: 12 }}>
        <div className="card" style={{ margin: 0 }}>
          <small style={{ color: 'var(--text-muted)' }}>Total Pieces</small>
          <h3 style={{ margin: '4px 0 0' }}>{items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}</h3>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <small style={{ color: 'var(--text-muted)' }}>Total Cost</small>
          <h3 style={{ margin: '4px 0 0' }}>${items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unit_cost || 0), 0).toFixed(2)}</h3>
        </div>
      </div>
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Equipment Name</th>
              <th>Cost Each</th>
              <th>Personnel Who Purchased</th>
              <th>Quantity</th>
              <th>Total Pieces</th>
              <th>Total Cost</th>
              <th>Adjust</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.name}</strong></td>
                <td>${Number(i.unit_cost).toFixed(2)}</td>
                <td>{i.purchased_by || '-'}</td>
                <td>{i.quantity}</td>
                <td>{i.quantity}</td>
                <td>${(Number(i.quantity) * Number(i.unit_cost)).toFixed(2)}</td>
                <td style={{ display: 'flex', gap: 4 }}>
                  <button className="btn btn-sm" onClick={() => updateStock(i.id, Math.max(0, i.quantity - 1))}>-1</button>
                  <button className="btn btn-sm" onClick={() => updateStock(i.id, i.quantity + 1)}>+1</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function QuotesView({ quotes, customers, onRefresh, onNewQuote }) {
  const convertQuote = async (id) => {
    const res = await fetch(`/api/quotes/${id}/convert`, { method: 'POST' })
    if (res.ok) {
      alert('Converted directly to active task!')
      onRefresh()
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Cost Estimates & Quotes</h2>
        <button className="btn btn-primary" onClick={onNewQuote}>+ Draft Quote</button>
      </div>
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Title</th>
              <th>Subtotal</th>
              <th>Total (Inc. Tax)</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {quotes.map((q) => (
              <tr key={q.id}>
                <td>#{q.id}</td>
                <td><strong>{q.title}</strong></td>
                <td>${Number(q.subtotal).toFixed(2)}</td>
                <td>${Number(q.total).toFixed(2)}</td>
                <td>{q.status}</td>
                <td>
                  {q.status !== 'Converted' && (
                    <button className="btn btn-sm btn-primary" onClick={() => convertQuote(q.id)}>Convert to Job</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TeamView({ users, currentUser, workerRequests, passwordRequests, onRefresh, onNewUser }) {
  const [teamError, setTeamError] = useState('')

  const toggleActive = async (user) => {
    try {
      const response = await fetch(`/api/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !user.active }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update account.')
      onRefresh()
    } catch (error) {
      setTeamError(error.message)
    }
  }

  const issueTemporaryPassword = async (url) => {
    try {
      const response = await fetch(url, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not issue a temporary password.')
      window.alert(`Temporary password (shown once): ${data.temporaryPassword}\nShare it privately. The worker must change it at sign-in.`)
      onRefresh()
    } catch (error) {
      setTeamError(error.message)
    }
  }

  const reviewWorkerRequest = async (id, decision) => {
    try {
      const response = await fetch(`/api/admin/worker-requests/${id}/${decision}`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update worker request.')
      onRefresh()
    } catch (error) {
      setTeamError(error.message)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>User Management & Roles</h2>
        {['superuser', 'admin'].includes(currentUser.role) && (
          <button className="btn btn-primary" onClick={onNewUser}>+ Add User</button>
        )}
      </div>
      {teamError && <p role="alert" style={{ color: '#ef4444' }}>{teamError}</p>}
      {currentUser.role === 'admin' && (
        <>
          <div className="card">
            <h3>Worker registration requests</h3>
            {workerRequests.length === 0
              ? <p style={{ color: 'var(--text-muted)' }}>No pending worker registrations.</p>
              : <div className="table-container"><table>
                  <thead><tr><th>Name</th><th>Email</th><th>Requested</th><th>Decision</th></tr></thead>
                  <tbody>{workerRequests.map((request) => (
                    <tr key={request.id}>
                      <td>{request.name}</td><td>{request.email}</td><td>{request.created_at}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-sm btn-primary" onClick={() => reviewWorkerRequest(request.id, 'approve')}>Approve</button>
                        <button className="btn btn-sm" onClick={() => reviewWorkerRequest(request.id, 'reject')}>Reject</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>}
          </div>
          <div className="card">
            <h3>Password recovery requests</h3>
            {passwordRequests.length === 0
              ? <p style={{ color: 'var(--text-muted)' }}>No pending password recovery requests.</p>
              : <div className="table-container"><table>
                  <thead><tr><th>Name</th><th>Email</th><th>Requested</th><th>Action</th></tr></thead>
                  <tbody>{passwordRequests.map((request) => (
                    <tr key={request.id}>
                      <td>{request.name}</td><td>{request.email}</td><td>{request.created_at}</td>
                      <td><button className="btn btn-sm btn-primary" onClick={() => issueTemporaryPassword(`/api/admin/password-reset-requests/${request.id}/issue`)}>Issue temporary password</button></td>
                    </tr>
                  ))}</tbody>
                </table></div>}
          </div>
        </>
      )}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Skills</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.name}</strong></td>
                <td>{u.email}</td>
                <td><span className="badge badge-normal">{u.role}</span></td>
                <td>{u.skills?.join(', ') || '-'}</td>
                <td>
                  <span className={`badge ${u.active ? 'badge-normal' : 'badge-urgent'}`}>
                    {u.approval_status === 'pending' ? 'Awaiting approval' : u.approval_status === 'rejected' ? 'Rejected' : u.active ? 'Active' : 'Suspended'}
                  </span>
                </td>
                <td style={{ display: 'flex', gap: 6 }}>
                  {currentUser.role === 'superuser' && (
                    <button className="btn btn-sm" onClick={() => toggleActive(u)}>
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  )}
                  {u.role !== 'superuser' && u.active && u.approval_status === 'approved' && (
                    <button className="btn btn-sm" onClick={() => issueTemporaryPassword(`/api/users/${u.id}/reset-password`)}>Reset password</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function SettingsView({ currentUser, settings, auditLogs, onRefresh, companySerial, onCompanySerialChange }) {
  const [companyName, setCompanyName] = useState(settings.company_name || '')
  const [brandColor, setBrandColor] = useState(settings.brand_color || '#dc2626')
  const [webhookUrl, setWebhookUrl] = useState(settings.webhook_url || '')
  const [totpSetup, setTotpSetup] = useState(null)
  const [totpVerifyCode, setTotpVerifyCode] = useState('')
  const [serialError, setSerialError] = useState('')
  const [serialBusy, setSerialBusy] = useState(false)

  const saveSettings = async () => {
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_name: companyName, brand_color: brandColor, webhook_url: webhookUrl }),
    })
    alert('Settings saved!')
    onRefresh()
  }

  const startTotp = async () => {
    const res = await fetch('/api/auth/2fa/setup', { method: 'POST' })
    const d = await res.json()
    setTotpSetup(d)
  }

  const confirmTotp = async () => {
    const res = await fetch('/api/auth/2fa/enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: totpVerifyCode }),
    })
    if (res.ok) {
      alert('2FA enabled successfully!')
      setTotpSetup(null)
      onRefresh()
    } else {
      alert('Invalid verification code.')
    }
  }

  const rotateCompanySerial = async () => {
    setSerialError('')
    setSerialBusy(true)
    try {
      const response = await fetch('/api/company/serial', { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not rotate the company serial.')
      onCompanySerialChange(data.serial)
    } catch (error) {
      setSerialError(error.message)
    } finally {
      setSerialBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <h2>System Settings & Hardening</h2>

      {/* 2FA Card */}
      <div className="card">
        <h3>Two-Factor Authentication (TOTP)</h3>
        {currentUser.totp_enabled ? (
          <p style={{ color: '#10b981' }}>✅ 2FA is active on your account.</p>
        ) : totpSetup ? (
          <div style={{ marginTop: 8 }}>
            <p>Secret: <code>{totpSetup.secret}</code></p>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Enter this secret into Google Authenticator or 1Password.</p>
            <input
              type="text"
              placeholder="6-digit code"
              value={totpVerifyCode}
              onChange={(e) => setTotpVerifyCode(e.target.value)}
              style={{ padding: 6, borderRadius: 4, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', marginRight: 8 }}
            />
            <button className="btn btn-sm btn-primary" onClick={confirmTotp}>Verify & Enable</button>
          </div>
        ) : (
          <button className="btn btn-sm btn-primary" onClick={startTotp} style={{ marginTop: 8 }}>Setup Authenticator 2FA</button>
        )}
      </div>

      {/* Company Branding & Webhooks */}
      {currentUser.role === 'superuser' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3>Worker registration serial</h3>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>Share this serial privately with workers. A company admin still has to approve each registration. Rotating it invalidates the previous serial.</p>
          {serialError && <p role="alert" style={{ color: '#ef4444' }}>{serialError}</p>}
          {companySerial && <code style={{ overflowWrap: 'anywhere', padding: 10, background: 'var(--bg-elevated)' }}>{companySerial}</code>}
          <button type="button" className="btn btn-primary" disabled={serialBusy} onClick={rotateCompanySerial}>
            {serialBusy ? 'Generating…' : companySerial ? 'Rotate company serial' : 'Generate company serial'}
          </button>
          {companySerial && <small style={{ color: 'var(--text-muted)' }}>This value is shown only once in this session. Generate a new serial if it is lost.</small>}
        </div>
      )}
      {currentUser.role === 'superuser' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3>Company Branding & Outgoing Webhooks</h3>
          <div>
            <label style={{ fontSize: '0.85rem' }}>Company Display Name</label>
            <input type="text" value={companyName} onChange={(e) => setCompanyName(e.target.value)} style={{ width: '100%', padding: 8, marginTop: 4, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          </div>
          <div>
            <label style={{ fontSize: '0.85rem' }}>Primary Brand Color</label>
            <input type="color" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} style={{ display: 'block', marginTop: 4, height: 40, width: 80 }} />
          </div>
          <div>
            <label style={{ fontSize: '0.85rem' }}>Webhook URL (Slack, Discord, Zapier)</label>
            <input type="text" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://hooks.slack.com/..." style={{ width: '100%', padding: 8, marginTop: 4, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn btn-primary" onClick={saveSettings}>Save Settings</button>
            <a href="/api/backup" className="btn" download>💾 Download Safe SQLite WAL Backup</a>
          </div>
        </div>
      )}

      {/* Audit Log */}
      {auditLogs.length > 0 && (
        <div className="card">
          <h3>Immutable Audit Log</h3>
          <div className="table-container" style={{ marginTop: 12, maxHeight: 300, overflowY: 'auto' }}>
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
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td>{log.created_at}</td>
                    <td>{log.actor_name || 'System'}</td>
                    <td><code>{log.action}</code></td>
                    <td>{log.target_type} #{log.target_id || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// --- FORM MODALS ---

function NewTaskModal({ users, customers, onClose, onCreated }) {
  const [customer, setCustomer] = useState('')
  const [location, setLocation] = useState('')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [fee, setFee] = useState(150)
  const [priority, setPriority] = useState('Normal')
  const [assignedTo, setAssignedTo] = useState('')
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer,
          location,
          date,
          fee,
          priority,
          assigned_to: assignedTo ? Number(assignedTo) : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not create task.')
      onCreated()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Create New Task / Work Order</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Customer Name" value={customer} onChange={(e) => setCustomer(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="text" required placeholder="Job Location / Address" value={location} onChange={(e) => setLocation(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="number" required placeholder="Service Fee ($)" value={fee} onChange={(e) => setFee(Number(e.target.value))} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <select value={priority} onChange={(e) => setPriority(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}>
            <option value="">Unassigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}
          </select>
          {error && <p role="alert" style={{ color: 'var(--danger, #ef4444)', margin: 0 }}>{error}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Task</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function NewCustomerModal({ onClose, onCreated }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [billingAddress, setBillingAddress] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, phone, billing_address: billingAddress }),
    })
    onCreated()
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Add New Customer</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Customer / Company Name" value={name} onChange={(e) => setName(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="tel" placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <textarea placeholder="Billing Address" value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Customer</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function NewInventoryModal({ onClose, onCreated }) {
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [unitCost, setUnitCost] = useState(0)
  const [purchasedBy, setPurchasedBy] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    await fetch('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, quantity, unit_cost: unitCost, purchased_by: purchasedBy }),
    })
    onCreated()
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Add Equipment Expense</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Equipment Name" value={name} onChange={(e) => setName(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="number" required min="0" step="0.01" placeholder="Cost Each ($)" value={unitCost} onChange={(e) => setUnitCost(Number(e.target.value))} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="text" required placeholder="Personnel Who Purchased" value={purchasedBy} onChange={(e) => setPurchasedBy(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="number" required min="1" placeholder="Quantity" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
            <span>Total Pieces</span>
            <strong>{quantity}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
            <span>Total Cost</span>
            <strong>${(quantity * unitCost).toFixed(2)}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Item</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function NewQuoteModal({ customers, onClose, onCreated }) {
  const [title, setTitle] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [itemDesc, setItemDesc] = useState('')
  const [itemPrice, setItemPrice] = useState(100)

  const submit = async (e) => {
    e.preventDefault()
    await fetch('/api/quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        customer_id: customerId ? Number(customerId) : null,
        items: [{ desc: itemDesc, qty: 1, price: itemPrice }],
      }),
    })
    onCreated()
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Draft New Cost Estimate</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Quote / Project Title" value={title} onChange={(e) => setTitle(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}>
            <option value="">Select Customer (Optional)</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input type="text" required placeholder="Line Item Description" value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="number" required placeholder="Estimated Price ($)" value={itemPrice} onChange={(e) => setItemPrice(Number(e.target.value))} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Quote</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function NewUserModal({ currentUser, onClose, onCreated }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [skills, setSkills] = useState('')
  const role = currentUser.role === 'superuser' ? 'admin' : 'worker'

  const submit = async (e) => {
    e.preventDefault()
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        email,
        password,
        role,
        skills: skills.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    })
    if (!res.ok) {
      const d = await res.json()
      alert(d.error || 'Failed to create user')
    } else {
      onCreated()
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Add Team Member</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Full Name" value={name} onChange={(e) => setName(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="email" required placeholder="Work Email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="password" required placeholder="Initial Password (min 12 chars)" value={password} onChange={(e) => setPassword(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>Account role: {role === 'admin' ? 'Administrator / Dispatcher' : 'Worker / Field Technician'}</p>
          <input type="text" placeholder="Skills (comma separated, e.g. HVAC, Electrical)" value={skills} onChange={(e) => setSkills(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create User</button>
          </div>
        </form>
      </div>
    </div>
  )
}
