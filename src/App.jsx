import React, { useCallback, useState, useEffect } from 'react'
import taskitLogo from './assets/taskit-logo.jpg'

const STATUSES = ['In Action', 'Cancelled', 'Finished']
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']
const DEFAULT_TASK_DATE = new Date().toISOString().slice(0, 10)
const DASHBOARD_TODAY = new Date().toISOString().slice(0, 10)

const fetchJson = async (url, options) => {
  const response = await fetch(url, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`)
  return data
}

const copyText = async (value) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }
  const field = document.createElement('textarea')
  field.value = value
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('Clipboard access is unavailable in this browser.')
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(null)
  const [settings, setSettings] = useState({})
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [activeTab, setActiveTab] = useState('tasks')
  const [theme, setTheme] = useState(localStorage.getItem('taskit_theme') || 'dark')
  
  // Data States
  const [tasks, setTasks] = useState([])
  const [selectedTask, setSelectedTask] = useState(null)
  const [customers, setCustomers] = useState([])
  const [inventory, setInventory] = useState([])
  const [, setQuotes] = useState([])
  const [users, setUsers] = useState([])
  const [workerRequests, setWorkerRequests] = useState([])
  const [passwordRequests, setPasswordRequests] = useState([])
  const [notifications, setNotifications] = useState([])
  const [kpis, setKpis] = useState(null)
  const [productivity, setProductivity] = useState([])
  const [todayAssignments, setTodayAssignments] = useState([])
  const [assignmentSlide, setAssignmentSlide] = useState(0)
  const [assignmentPaused, setAssignmentPaused] = useState(false)
  const [auditLogs, setAuditLogs] = useState([])
  const [taskPage, setTaskPage] = useState('active')
  
  // Search modal (Ctrl+F)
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
  const [authUsername, setAuthUsername] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [showAuthPassword, setShowAuthPassword] = useState(false)
  const [authTotp, setAuthTotp] = useState('')
  const [needsTotp, setNeedsTotp] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authMode, setAuthMode] = useState('login')
  const [companySerial, setCompanySerial] = useState('')
  const [registrationForm, setRegistrationForm] = useState({ name: '', email: '', password: '', companySerial: '' })
  const [pendingRegistration, setPendingRegistration] = useState(null)
  const [needsCompanySerial, setNeedsCompanySerial] = useState(false)
  const [superuserVerified, setSuperuserVerified] = useState(false)
  const [superuserConfirmedAt, setSuperuserConfirmedAt] = useState(0)
  const [reauthPassword, setReauthPassword] = useState('')
  const [passwordChangeForm, setPasswordChangeForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [passwordChangeError, setPasswordChangeError] = useState('')
  const [generatedCompanySerial, setGeneratedCompanySerial] = useState('')
  const [confirmationClock, setConfirmationClock] = useState(0)

  // Offline banner
  const [, setIsOnline] = useState(navigator.onLine)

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

  // Ctrl+F Global Search
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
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
      .then(async (response) => {
        if (response.status === 401) return null
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || `Profile request failed (${response.status}).`)
        return data
      })
      .then((data) => {
        if (data?.user) {
          setCurrentUser(data.user)
          setSettings(data.settings || {})
          setSuperuserVerified(data.user.role !== 'superuser' || !data.superuserReauthRequired)
        }
      })
      .catch((error) => console.error('Could not load the current profile:', error))
  }, [])

  // Fetch main entities whenever user changes or tab changes
  const refreshData = useCallback(async () => {
    if (!currentUser) return
    if (currentUser.must_change_password || (currentUser.role === 'superuser' && !superuserVerified)) return
    setDataLoading(true)
    setDataError('')
    const entities = [
      ['/api/tasks', setTasks, 'tasks'],
      ['/api/customers', setCustomers, 'customers'],
      ['/api/inventory', setInventory, 'items'],
      ['/api/quotes', setQuotes, 'quotes'],
      ['/api/users', setUsers, 'users'],
      ['/api/notifications', setNotifications, 'notifications'],
    ]
    await Promise.all(entities.map(async ([path, update, key]) => {
      try {
        const data = await fetchJson(path)
        update(data[key] || [])
      } catch (error) {
        setDataError(`Could not load ${key}. ${error.message}`)
        console.error(`Could not refresh ${path}:`, error)
      }
    }))
    try {
      const dashboard = await fetchJson('/api/analytics/dashboard')
      setKpis(dashboard.kpis)
      setProductivity(dashboard.productivity || [])
      setTodayAssignments(dashboard.todayAssignments || [])
    } catch (error) {
      setDataError(`Could not load dashboard data. ${error.message}`)
      console.error('Could not refresh the analytics dashboard:', error)
    }
    if (['superuser', 'admin'].includes(currentUser.role)) {
      try {
        const data = await fetchJson('/api/audit-log')
        setAuditLogs(data.logs || [])
      } catch (error) {
        setDataError(`Could not load admin activity. ${error.message}`)
        console.error('Could not refresh the audit log:', error)
      }
    }
    if (currentUser.role === 'admin') {
      await Promise.all([
        ['/api/admin/worker-requests', setWorkerRequests],
        ['/api/admin/password-reset-requests', setPasswordRequests],
      ].map(async ([path, update]) => {
        try {
          const data = await fetchJson(path)
          update(data.requests || [])
        } catch (error) {
          setDataError(`Could not load admin requests. ${error.message}`)
          console.error(`Could not refresh ${path}:`, error)
        }
      }))
    }
    setDataLoading(false)
  }, [currentUser, superuserVerified])

  useEffect(() => {
    Promise.resolve().then(refreshData)
  }, [refreshData])

  const selectedTaskId = selectedTask?.id
  const pendingAdminCount = currentUser?.role === 'admin' ? workerRequests.length + passwordRequests.length : 0
  const confirmationMinutesLeft = superuserConfirmedAt
    ? Math.max(0, Math.ceil((15 * 60 * 1000 - (confirmationClock - superuserConfirmedAt)) / 60000))
    : null
  const openJobs = tasks.filter((task) => !['Finished', 'Cancelled'].includes(task.status))
  const overdueJobs = openJobs
    .filter((task) => task.date < DASHBOARD_TODAY)
    .sort((first, second) => first.date.localeCompare(second.date))
  const currentAssignment = todayAssignments.length
    ? todayAssignments[assignmentSlide % todayAssignments.length]
    : null

  useEffect(() => {
    if (!superuserConfirmedAt) return undefined
    const timer = window.setInterval(() => setConfirmationClock(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [superuserConfirmedAt])

  useEffect(() => {
    if (activeTab !== 'dashboard' || assignmentPaused || todayAssignments.length < 2) return undefined
    const timer = window.setInterval(() => {
      setAssignmentSlide((current) => (current + 1) % todayAssignments.length)
    }, 6500)
    return () => window.clearInterval(timer)
  }, [activeTab, assignmentPaused, todayAssignments.length])

  useEffect(() => {
    if (!currentUser || currentUser.must_change_password || (currentUser.role === 'superuser' && !superuserVerified)) return
    const page = selectedTaskId
      ? 'Task Details'
      : activeTab === 'tasks' && taskPage !== 'active'
        ? taskPage === 'cancelled' ? 'Cancelled Jobs' : 'Finished Jobs'
        : ({ inventory: 'Expenses', report: 'Report', database: 'Database' }[activeTab] || activeTab[0].toUpperCase() + activeTab.slice(1))
    fetch('/api/analytics/page-view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page }),
    }).then((response) => {
      if (!response.ok) console.error('Could not record page view:', response.status)
    }).catch((error) => console.error('Could not record page view:', error))
  }, [activeTab, currentUser, selectedTaskId, superuserVerified, taskPage])

  // Instant Search Handler
  useEffect(() => {
    if (!searchQuery.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetchJson(`/api/search?q=${encodeURIComponent(searchQuery)}`, { signal: controller.signal })
        .then((d) => setSearchResults(d))
        .catch((error) => {
          if (error.name !== 'AbortError') console.error('Task search failed:', error)
        })
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchQuery])

  const handleLogin = async (e) => {
    e.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      const identifier = authUsername.trim()
      const loginPayload = identifier.includes('@')
        ? { email: identifier, password: authPassword, totpCode: authTotp, ...(needsCompanySerial ? { companySerial } : {}) }
        : { username: identifier, password: authPassword, totpCode: authTotp, ...(needsCompanySerial ? { companySerial } : {}) }
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginPayload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Login failed')
      if (data.requiresCompanySerial) {
        setNeedsCompanySerial(true)
        setAuthNotice('Enter the company serial provided by your administrator. You will only need to do this once.')
        return
      }
      if (data.requires2FA) {
        setNeedsTotp(true)
        return
      }
      setCurrentUser(data.user)
      setSettings(data.settings || {})
      setSuperuserVerified(data.user.role !== 'superuser')
      setNeedsTotp(false)
      setAuthUsername('')
      setAuthPassword('')
      setAuthTotp('')
      setCompanySerial('')
      setNeedsCompanySerial(false)
      setAuthNotice('')
    } catch (err) {
      setAuthError(err.message)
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
      const identifier = authUsername.trim()
      const res = await fetch('/api/auth/password-reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(identifier.includes('@') ? { email: identifier } : { username: identifier }),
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

  const handleRegistration = async (event) => {
    event.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      const data = await fetchJson('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registrationForm),
      })
      setPendingRegistration({ username: data.user?.username, email: registrationForm.email })
      setRegistrationForm({ name: '', email: '', password: '', companySerial: '' })
      setAuthNotice(data.message || 'Your request was submitted for approval.')
      setAuthMode('pending')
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
      const confirmedAt = Date.now()
      setSuperuserConfirmedAt(confirmedAt)
      setConfirmationClock(confirmedAt)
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
    try {
      await fetchJson('/api/auth/logout', { method: 'POST' })
    } catch (error) {
      alert(error.message)
    } finally {
      setCurrentUser(null)
      setSelectedTask(null)
      setSuperuserVerified(false)
      setAuthMode('login')
      setWorkerRequests([])
      setPasswordRequests([])
      setGeneratedCompanySerial('')
      setReauthPassword('')
    }
  }

  const openTaskDetail = async (id) => {
    try {
      const data = await fetchJson(`/api/tasks/${id}`)
      setSelectedTask(data.task)
    } catch (error) {
      alert(error.message)
    }
  }

  const openDashboardTask = async (id) => {
    setActiveTab('tasks')
    await openTaskDetail(id)
  }

  // --- RENDER LOGIN IF NOT LOGGED IN ---
  if (!currentUser) {
    const authSubmit = authMode === 'forgot' ? handlePasswordResetRequest : authMode === 'join' ? handleRegistration : handleLogin
    return (
      <div className="auth-wrapper">
        <div className="card auth-card" style={{ maxWidth: 460 }}>
          {/* Brand */}
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            <img
              src={taskitLogo}
              alt="TaskIT"
              style={{ height: 68, width: 'auto', maxWidth: '100%', objectFit: 'contain', borderRadius: 8, margin: '0 auto 10px', display: 'block' }}
            />
            <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '0.9rem' }}>Field Service &amp; Operations</p>
          </div>

          {/* Alerts */}
          {authError && <div className="alert alert-error" style={{ marginBottom: 20 }} role="alert">{authError}</div>}
          {authNotice && authMode !== 'pending' && <div className="alert alert-success" style={{ marginBottom: 20 }} role="status">{authNotice}</div>}

          {authMode === 'pending' ? (
            <section className="registration-pending" role="status" aria-live="polite">
              <span className="registration-pending-mark" aria-hidden="true">✓</span>
              <p className="dashboard-eyebrow">REQUEST RECEIVED</p>
              <h2>Awaiting workspace approval</h2>
              <p>{authNotice || 'Your registration request has been sent.'} A Client Admin must approve your account before you can sign in. You can close this page; no second request is needed.</p>
              {pendingRegistration && <p className="pending-login-detail">After approval, sign in as <strong>{pendingRegistration.username}</strong> ({pendingRegistration.email}).</p>}
              <button type="button" className="btn btn-primary" onClick={() => { setAuthMode('login'); setAuthNotice(''); setAuthError('') }}>Return to sign in</button>
            </section>
          ) : (
          <>
          {authMode !== 'forgot' && (
            <div className="auth-tabs" role="tablist" aria-label="Account access">
              <button type="button" role="tab" aria-selected={authMode === 'login'} className={`auth-tab ${authMode === 'login' ? 'active' : ''}`} onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice('') }}>Sign In</button>
              <button type="button" role="tab" aria-selected={authMode === 'join'} className={`auth-tab ${authMode === 'join' ? 'active' : ''}`} onClick={() => { setAuthMode('join'); setAuthError(''); setAuthNotice('') }}>Join Workspace with Serial</button>
            </div>
          )}

          <h2 style={{ margin: '0 0 20px', fontSize: '1.1rem' }}>
            {authMode === 'forgot' ? 'Reset your password' : authMode === 'join' ? 'Request a worker account' : 'Sign in to your workspace'}
          </h2>

          <form className="login-form" onSubmit={authSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {authMode === 'join' ? (
              <>
                <div className="form-group"><label htmlFor="join-name">Full name</label><input id="join-name" type="text" required maxLength="100" autoComplete="name" value={registrationForm.name} onChange={(event) => setRegistrationForm((form) => ({ ...form, name: event.target.value }))} /></div>
                <div className="form-group"><label htmlFor="join-email">Email</label><input id="join-email" type="email" required autoComplete="email" value={registrationForm.email} onChange={(event) => setRegistrationForm((form) => ({ ...form, email: event.target.value }))} /></div>
                <div className="form-group"><label htmlFor="join-password">Create password</label><input id="join-password" type="password" required minLength="12" maxLength="200" autoComplete="new-password" placeholder="At least 12 characters" value={registrationForm.password} onChange={(event) => setRegistrationForm((form) => ({ ...form, password: event.target.value }))} /><small className="password-hint">Use 12 or more characters. You can sign in after an admin approves your request.</small></div>
                <div className="form-group"><label htmlFor="join-serial">Workspace registration serial</label><input id="join-serial" type="text" required maxLength="100" autoComplete="off" value={registrationForm.companySerial} onChange={(event) => setRegistrationForm((form) => ({ ...form, companySerial: event.target.value }))} /></div>
              </>
            ) : (
              <div className="form-group">
                <label htmlFor="auth-username">Username or email</label>
                <input id="auth-username" type="text" required minLength="3" maxLength="254" value={authUsername} onChange={(e) => setAuthUsername(e.target.value)} autoComplete="username" placeholder="Username or email" />
              </div>
            )}
            {authMode === 'login' && (
              <div className="form-group">
                <label>Password</label>
                <div className="password-input-wrap">
                  <input
                    id="auth-password"
                    type={showAuthPassword ? 'text' : 'password'}
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    className="password-visibility-toggle"
                    aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                    aria-controls="auth-password"
                    aria-pressed={showAuthPassword}
                    onClick={() => setShowAuthPassword((visible) => !visible)}
                  >
                    {showAuthPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            )}
            {needsCompanySerial && authMode === 'login' && (
              <div className="form-group">
                <label>Company serial</label>
                <input type="text" required value={companySerial} onChange={(event) => setCompanySerial(event.target.value)} autoComplete="off" placeholder="Enter once on this device" />
              </div>
            )}
            {needsTotp && authMode === 'login' && (
              <div className="form-group">
                <label>Authenticator code</label>
                <input type="text" inputMode="numeric" placeholder="6-digit code" value={authTotp} onChange={(e) => setAuthTotp(e.target.value)} />
              </div>
            )}
            <button type="submit" disabled={authBusy} className="btn btn-primary btn-lg" style={{ justifyContent: 'center', marginTop: 4 }}>
              {authBusy ? 'Please wait…' : authMode === 'forgot' ? 'Request password help' : authMode === 'join' ? 'Submit for approval' : needsTotp ? 'Verify code' : needsCompanySerial ? 'Verify company serial' : 'Sign in'}
            </button>
          </form>

          <hr className="divider" style={{ margin: '20px 0' }} />
          {authMode === 'login' && <button type="button" className="btn btn-sm" onClick={() => { setAuthMode('forgot'); setAuthError(''); setAuthNotice('') }}>Forgot password?</button>}
          {authMode === 'forgot' && <><button type="button" className="btn btn-sm" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice('') }}>Back to sign in</button><p className="password-hint">Your Client Admin will review eligible recovery requests.</p></>}
          {authMode === 'join' && <p className="password-hint">Your request stays pending until a Client Admin approves it. Submitting does not grant workspace access.</p>}
          </>
          )}
        </div>
      </div>
    )
  }

  if (currentUser.must_change_password) {
    const password = passwordChangeForm.newPassword
    const passwordCriteria = [
      ['12 or more characters', password.length >= 12],
      ['Uppercase and lowercase letters', /[a-z]/.test(password) && /[A-Z]/.test(password)],
      ['At least one number', /\d/.test(password)],
      ['At least one symbol', /[^A-Za-z0-9]/.test(password)],
    ]
    return (
      <div className="auth-wrapper">
        <form className="card auth-card" onSubmit={handlePasswordChange} style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ textAlign: 'center', marginBottom: 8 }}>
            <h2 style={{ margin: '0 0 6px' }}>Choose a new password</h2>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-muted)' }}>This one-time password is for first access or account recovery. Replace it before entering your workspace.</p>
          </div>
          {passwordChangeError && <div className="alert alert-error" role="alert">{passwordChangeError}</div>}
          <div className="form-group">
            <label>Temporary password</label>
            <input type="password" autoComplete="current-password" placeholder="Enter temporary password" minLength="12" required style={{ color: '#000' }} value={passwordChangeForm.currentPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, currentPassword: event.target.value }))} />
          </div>
          <div className="form-group">
            <label>New password</label>
            <input type="password" autoComplete="new-password" placeholder="At least 12 characters" minLength="12" maxLength="200" required style={{ color: '#000' }} value={passwordChangeForm.newPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, newPassword: event.target.value }))} aria-describedby="password-criteria" />
            <ul id="password-criteria" className="password-criteria" aria-live="polite">
              {passwordCriteria.map(([label, passed]) => <li key={label} className={passed ? 'passed' : ''}><span aria-hidden="true">{passed ? '✓' : '○'}</span>{label}</li>)}
            </ul>
          </div>
          <div className="form-group">
            <label>Confirm new password</label>
            <input type="password" autoComplete="new-password" placeholder="Repeat new password" minLength="12" required style={{ color: '#000' }} value={passwordChangeForm.confirmPassword} onChange={(event) => setPasswordChangeForm((current) => ({ ...current, confirmPassword: event.target.value }))} />
          </div>
          <button type="submit" className="btn btn-primary btn-lg" style={{ justifyContent: 'center' }} disabled={password.length < 12 || passwordChangeForm.newPassword !== passwordChangeForm.confirmPassword}>Set new password</button>
          <button type="button" className="btn" style={{ justifyContent: 'center' }} onClick={handleLogout}>Log out</button>
        </form>
      </div>
    )
  }

  const TAB_CONFIG = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'tasks',     label: 'Tasks'     },
    { id: 'inventory', label: 'Expenses'  },
    { id: 'team',      label: 'Team'      },
    { id: 'settings',  label: 'Settings'  },
    { id: 'reports',   label: 'Reports',  spacer: true },
    { id: 'help',      label: 'Help'      },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: 'var(--bg-primary)' }}>

      {/* ── Top Navbar ───────────────────────────────── */}
      <header className="app-topbar" style={{
        background: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-color)',
        padding: '0 28px',
        height: 56,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        position: 'sticky',
        top: 0,
        zIndex: 20,
        boxShadow: 'var(--shadow-xs)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src={taskitLogo}
              alt="TaskIT"
              style={{ height: 34, width: 'auto', objectFit: 'contain', borderRadius: 6, display: 'block' }}
            />
            <div className="workspace-heading">
              <span className={currentUser.role === 'superuser' ? 'workspace-context owner-context' : 'workspace-context'}>
                <span>{settings.company_name || 'Active workspace'}</span>
                <small>{currentUser.role === 'superuser' ? 'Owner workspace' : 'Active workspace'}</small>
              </span>
            </div>
          </div>

          {/* Search pill */}
          <button
            onClick={() => setSearchOpen(true)}
            style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '7px 14px', borderRadius: 8,
              background: 'var(--bg-elevated)', border: '1px solid var(--border-color)',
              color: 'var(--text-muted)', fontSize: '0.85rem', cursor: 'pointer',
              minWidth: 200,
            }}
          >
            <span>Search</span>
            <span style={{ flex: 1 }}>Search…</span>
            <kbd style={{ fontSize: '0.72rem', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: 4, padding: '1px 5px', color: 'var(--text-subtle)' }}>⌘K</kbd>
          </button>
        </div>

        {/* Right controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Notifications */}
          <button className="btn btn-sm" style={{ position: 'relative' }} onClick={async () => {
            try {
              await fetchJson('/api/notifications/read-all', { method: 'POST' })
              setNotifications(notifications.map((n) => ({ ...n, is_read: 1 })))
            } catch (error) {
              alert(error.message)
            }
          }}>
            🔔
            {notifications.filter((n) => !n.is_read).length > 0 && (
              <span style={{
                position: 'absolute', top: 2, right: 2,
                background: 'var(--brand-color)', color: '#fff',
                borderRadius: 99, padding: '0 4px', fontSize: '0.65rem', fontWeight: 700,
                lineHeight: '14px', minWidth: 14, textAlign: 'center',
              }}>
                {notifications.filter((n) => !n.is_read).length}
              </span>
            )}
          </button>

          {/* Theme */}
          <select value={theme} onChange={(e) => setTheme(e.target.value)} style={{
            padding: '5px 8px', borderRadius: 7, fontSize: '0.82rem',
            background: 'var(--bg-elevated)', border: '1px solid var(--border-color)',
          }}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="high-contrast">Contrast</option>
          </select>

          {/* User chip */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '5px 12px', borderRadius: 8,
            background: 'var(--bg-elevated)', border: '1px solid var(--border-color)',
            fontSize: '0.82rem',
          }}>
            <span style={{
              width: 24, height: 24, borderRadius: '50%',
              background: 'var(--brand-soft)', color: 'var(--brand-color)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontWeight: 700, fontSize: '0.75rem',
            }}>
              {currentUser.name?.[0]?.toUpperCase()}
            </span>
            <span style={{ fontWeight: 500 }}>{currentUser.name}</span>
            <span style={{ color: 'var(--text-subtle)', textTransform: 'capitalize' }}>· {currentUser.role}</span>
          </div>

          {currentUser.role === 'superuser' && superuserVerified && confirmationMinutesLeft !== null && (
            <span className={`sudo-session-indicator ${confirmationMinutesLeft ? '' : 'expired'}`} role="status">
              {confirmationMinutesLeft ? `Database confirmed · ${confirmationMinutesLeft}m` : 'Database confirmation may need renewal'}
            </span>
          )}

          <button className="btn btn-sm" onClick={handleLogout}>Sign out</button>
        </div>
      </header>

      {/* ── Tab Navigation ───────────────────────────── */}
      <nav className="app-nav" style={{
        background: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-color)',
        padding: '0 28px',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        overflowX: 'auto',
      }}>
        {TAB_CONFIG.map((tab) => (
          <button
            key={tab.id}
            onClick={() => { setActiveTab(tab.id); setSelectedTask(null); if (tab.id === 'tasks') setTaskPage?.('active') }}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '11px 14px',
              background: 'none', border: 'none', cursor: 'pointer',
              borderBottom: activeTab === tab.id ? '2px solid var(--brand-color)' : '2px solid transparent',
              color: activeTab === tab.id ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: activeTab === tab.id ? 600 : 400,
              fontSize: '0.875rem',
              whiteSpace: 'nowrap',
              transition: 'color 150ms',
              marginLeft: tab.spacer ? 'auto' : 0,
            }}
          >
            <span>{tab.label}</span>
            {tab.id === 'team' && pendingAdminCount > 0 && <span className="nav-count" aria-label={`${pendingAdminCount} pending admin actions`}>{pendingAdminCount}</span>}
          </button>
        ))}
        {currentUser.role === 'superuser' && (
          <button
            onClick={() => { setActiveTab('database'); setSelectedTask(null) }}
            style={{
              padding: '11px 14px',
              background: 'none', border: 'none', cursor: 'pointer',
              borderBottom: activeTab === 'database' ? '2px solid var(--brand-color)' : '2px solid transparent',
              color: activeTab === 'database' ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: activeTab === 'database' ? 600 : 400,
              fontSize: '0.875rem', whiteSpace: 'nowrap', transition: 'color 150ms',
            }}
          >Database</button>
        )}
      </nav>

      {/* ── Workspace ────────────────────────────────── */}
      <main className="app-main" style={{ flex: 1, padding: '28px 32px', maxWidth: 1440, margin: '0 auto', width: '100%' }}>
        {dataLoading && <p className="data-status" role="status">Loading workspace data…</p>}
        {dataError && <div className="data-error" role="alert"><span>{dataError}</span><button type="button" className="btn btn-sm" onClick={refreshData}>Retry</button></div>}
        {/* DASHBOARD */}
        {activeTab === 'dashboard' && kpis && (
          <div className="dashboard-view">
            <header className="dashboard-intro">
              <div>
                <p className="dashboard-eyebrow">{new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${DASHBOARD_TODAY}T12:00:00`))} <span>/</span> OPERATIONS</p>
                <h1>Today at a glance</h1>
                <p>Keep the day moving. See what needs attention and where the team is headed.</p>
              </div>
              {['superuser', 'admin'].includes(currentUser.role) && (
                <button className="btn btn-primary" onClick={() => setActiveTab('tasks')}>View all jobs <span aria-hidden="true">↗</span></button>
              )}
            </header>
            {currentUser.role === 'admin' && <DashboardAdminQueues workerRequests={workerRequests} passwordRequests={passwordRequests} onRefresh={refreshData} />}
            <div className="grid-cols-4">
              {[
                { label: 'Open Jobs',          value: kpis.openTasks,                              color: 'var(--text-main)', icon: '📋' },
                { label: 'Overdue Tasks',       value: kpis.overdueTasks,                           color: '#DC2626',          icon: '⚠️' },
                { label: "Today's Completions", value: kpis.todayCompletions,                       color: '#059669',          icon: '✅' },
                { label: 'Month Revenue',       value: `$${Number(kpis.monthlyRevenue).toFixed(2)}`,color: 'var(--text-main)', icon: '💰' },
              ].map((kpi) => (
                <div key={kpi.label} className="stat-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div className="stat-card__label">{kpi.label}</div>
                    <span style={{ fontSize: '1.2rem' }}>{kpi.icon}</span>
                  </div>
                  <div className="stat-card__value" style={{ color: kpi.color }}>{kpi.value}</div>
                </div>
              ))}
            </div>

            <div className="dashboard-route-grid">
              <section className="dashboard-panel today-route-panel" aria-label="Today's job slideshow">
                <div className="dashboard-panel-head">
                  <div>
                    <p className="dashboard-eyebrow">ON THE ROUTE</p>
                    <h2>Today’s jobs</h2>
                  </div>
                  <div className="route-controls">
                    <span className="route-counter">{todayAssignments.length ? `${(assignmentSlide % todayAssignments.length) + 1} / ${todayAssignments.length}` : '0 jobs'}</span>
                    {todayAssignments.length > 1 && (
                      <>
                        <button className="route-control" type="button" aria-label="Previous job" onClick={() => setAssignmentSlide((current) => (current - 1 + todayAssignments.length) % todayAssignments.length)}>‹</button>
                        <button className="route-control" type="button" aria-label={assignmentPaused ? 'Resume slideshow' : 'Pause slideshow'} onClick={() => setAssignmentPaused((paused) => !paused)}>{assignmentPaused ? '▶' : 'Ⅱ'}</button>
                        <button className="route-control" type="button" aria-label="Next job" onClick={() => setAssignmentSlide((current) => (current + 1) % todayAssignments.length)}>›</button>
                      </>
                    )}
                  </div>
                </div>
                {currentAssignment ? (
                  <article className="route-slide" key={currentAssignment.id}>
                    <div className="route-slide-topline">
                      <span className="route-stop-number">STOP {String((assignmentSlide % todayAssignments.length) + 1).padStart(2, '0')}</span>
                      <span className={`status-badge status-${currentAssignment.status.toLowerCase().replace(/\s+/g, '-')}`}>{currentAssignment.status}</span>
                    </div>
                    <h3>{currentAssignment.customer}</h3>
                    <div className="route-details">
                      <div className="route-detail route-location">
                        <span className="route-detail-mark" aria-hidden="true">⌖</span>
                        <div><small>WHERE</small><strong>{currentAssignment.location || 'Location not set'}</strong></div>
                      </div>
                      <div className="route-detail">
                        <span className="route-detail-mark" aria-hidden="true">◷</span>
                        <div><small>WHEN</small><strong>{currentAssignment.scheduled_start || currentAssignment.scheduled_end ? `${currentAssignment.scheduled_start || 'Flexible'}${currentAssignment.scheduled_end ? ` – ${currentAssignment.scheduled_end}` : ''}` : 'Time not set'}</strong></div>
                      </div>
                      <div className="route-detail">
                        <span className="route-detail-mark" aria-hidden="true">◎</span>
                        <div><small>ASSIGNED TO</small><strong>{currentAssignment.assignee_name}</strong></div>
                      </div>
                      <div className="route-pay">
                        <small>JOB PAY</small>
                        <strong>{currentAssignment.fee === null ? 'Not available' : `$${Number(currentAssignment.fee).toFixed(2)}`}</strong>
                      </div>
                    </div>
                    <div className="route-slide-footer">
                      <span>Job #{currentAssignment.id}</span>
                      <button className="btn btn-sm" type="button" onClick={() => openDashboardTask(currentAssignment.id)}>Open job <span aria-hidden="true">↗</span></button>
                    </div>
                  </article>
                ) : (
                  <div className="route-empty"><span aria-hidden="true">—</span><strong>No assigned jobs today</strong><p>New assignments will appear here as they are scheduled.</p></div>
                )}
                {todayAssignments.length > 1 && (
                  <div className="route-progress" aria-label="Choose a job">
                    {todayAssignments.map((assignment, index) => (
                      <button key={assignment.id} type="button" aria-label={`Show job ${index + 1}`} aria-current={index === assignmentSlide % todayAssignments.length ? 'step' : undefined} onClick={() => setAssignmentSlide(index)} />
                    ))}
                  </div>
                )}
              </section>

              <section className="dashboard-panel overdue-panel" aria-label="Overdue jobs">
                <div className="dashboard-panel-head">
                  <div>
                    <p className="dashboard-eyebrow">NEEDS ATTENTION</p>
                    <h2>Overdue</h2>
                  </div>
                  <span className="dashboard-count dashboard-count-alert">{overdueJobs.length}</span>
                </div>
                {overdueJobs.length ? (
                  <div className="dashboard-job-list">
                    {overdueJobs.slice(0, 4).map((task) => {
                      const daysLate = Math.max(1, Math.floor((Date.parse(`${DASHBOARD_TODAY}T00:00:00Z`) - Date.parse(`${task.date}T00:00:00Z`)) / 86_400_000))
                      return (
                        <button className="dashboard-job-row overdue-job-row" key={task.id} type="button" onClick={() => openDashboardTask(task.id)}>
                          <span className="job-row-date">{daysLate}d</span>
                          <span className="job-row-copy"><strong>{task.customer}</strong><small>{task.location || 'Location not set'}</small></span>
                          <span className="job-row-arrow" aria-hidden="true">↗</span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="dashboard-clear-state"><span aria-hidden="true">✓</span><strong>Nothing overdue</strong><small>Your open jobs are on schedule.</small></div>
                )}
                {overdueJobs.length > 4 && <button className="dashboard-text-link" type="button" onClick={() => { setTaskPage('active'); setActiveTab('tasks') }}>See all {overdueJobs.length} overdue jobs</button>}
              </section>
            </div>

            <div className="dashboard-queues">
              <section className="dashboard-panel open-jobs-panel" aria-label="Open jobs">
                <div className="dashboard-panel-head">
                  <div>
                    <p className="dashboard-eyebrow">WORK IN PROGRESS</p>
                    <h2>Open jobs</h2>
                  </div>
                  <div className="queue-heading-actions">
                    <span className="dashboard-count">{openJobs.length}</span>
                    <button className="dashboard-text-link" type="button" onClick={() => { setTaskPage('active'); setActiveTab('tasks') }}>All jobs <span aria-hidden="true">↗</span></button>
                  </div>
                </div>
                {openJobs.length ? (
                  <div className="open-job-grid">
                    {openJobs.slice(0, 6).map((task) => (
                      <button className="open-job-card" key={task.id} type="button" onClick={() => openDashboardTask(task.id)}>
                        <span className="open-job-card-top"><span>#{task.id}</span><span className={`status-badge status-${task.status.toLowerCase().replace(/\s+/g, '-')}`}>{task.status}</span></span>
                        <strong className="open-job-customer">{task.customer}</strong>
                        <span className="open-job-location">{task.location || 'Location not set'}</span>
                        <span className="open-job-card-bottom"><span>{task.date}</span><strong>{currentUser.role === 'worker' && !currentUser.can_view_billing ? 'Not available' : `$${Number(task.fee || 0).toFixed(2)}`}</strong></span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="dashboard-clear-state"><span aria-hidden="true">✓</span><strong>All caught up</strong><small>No open jobs right now.</small></div>
                )}
                {openJobs.length > 6 && <button className="dashboard-text-link queue-more-link" type="button" onClick={() => { setTaskPage('active'); setActiveTab('tasks') }}>View all {openJobs.length} open jobs</button>}
              </section>
            </div>

            <div className="card">
              <h3>Worker Productivity & Throughput</h3>
              <div className="table-container" style={{ marginTop: 12 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Worker</th>
                      <th>Total Assigned</th>
                      <th>Finished</th>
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
              <a href="/api/export/tasks" className="btn btn-sm" download>Export Tasks (CSV)</a>
              <a href="/api/export/customers" className="btn btn-sm" download>Export Customers (CSV)</a>
              <a href="/api/export/time_logs" className="btn btn-sm" download>Export Time Logs (CSV)</a>
            </div>
          </div>
        )}

        {/* TAB 2: TASKS */}
        {activeTab === 'tasks' && !selectedTask && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2>{taskPage === 'active' ? 'Field Tasks & Work Orders' : taskPage === 'cancelled' ? 'Cancelled Jobs' : 'Finished Jobs'}</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {taskPage !== 'active' && <button className="btn" onClick={() => setTaskPage('active')}>← Back to Tasks</button>}
                {taskPage === 'active' && <>
                  <button className="btn" onClick={() => setTaskPage('cancelled')}>Cancelled Jobs</button>
                  <button className="btn" onClick={() => setTaskPage('finished')}>Finished Jobs</button>
                </>}
                <button className="btn btn-primary" onClick={() => setShowNewTaskModal(true)}>+ New Task</button>
              </div>
            </div>
            
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Customer & Location</th>
                    <th>Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.filter((task) => taskPage === 'active'
                    ? !['Finished', 'Cancelled'].includes(task.status)
                    : task.status === (taskPage === 'cancelled' ? 'Cancelled' : 'Finished')).map((t, index) => (
                    <tr key={t.id}>
                      <td>{index + 1}</td>
                      <td>{t.date}</td>
                      <td>{t.scheduled_start || t.scheduled_end ? `${t.scheduled_start || '—'} - ${t.scheduled_end || '—'}` : '—'}</td>
                      <td>
                        <span className={`badge badge-${t.priority.toLowerCase()}`}>{t.priority}</span>
                      </td>
                      <td>
                        <span className={`status-badge status-${t.status.toLowerCase().replace(/\s+/g, '-')}`}>{t.status}</span>
                      </td>
                      <td>
                        <button type="button" className="btn btn-sm" onClick={() => openTaskDetail(t.id)} title={`Open job ${t.id}`}><strong>{t.customer}</strong></button>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{t.location}</div>
                      </td>
                      <td>${Number(t.fee).toFixed(2)}</td>
                    </tr>
                  ))}
                  {tasks.filter((task) => taskPage === 'active'
                    ? !['Finished', 'Cancelled'].includes(task.status)
                    : task.status === (taskPage === 'cancelled' ? 'Cancelled' : 'Finished')).length === 0 && (
                    <tr><td colSpan="7">No {taskPage === 'active' ? 'active' : taskPage} jobs found.</td></tr>
                  )}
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

        {activeTab === 'report' && <ReportView currentUser={currentUser} />}

        {activeTab === 'help' && <HelpView />}
        {activeTab === 'database' && currentUser.role === 'superuser' && <DatabaseInspector />}
      </main>

      {/* Global Search Modal (Ctrl+F) */}
      {searchOpen && (
        <div className="modal-overlay" onClick={() => setSearchOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              type="text"
              placeholder="Search tasks, clients, addresses, workers..."
              value={searchQuery}
              onChange={(e) => {
                const query = e.target.value
                setSearchQuery(query)
                if (!query.trim()) setSearchResults({ tasks: [], customers: [], users: [] })
              }}
              style={{ width: '100%', padding: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', borderRadius: 6, fontSize: '1.1rem', color: '#000' }}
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

      {currentUser.role === 'superuser' && !superuserVerified && (
        <div className="modal-overlay sudo-overlay">
          <form className="modal-box sudo-modal" role="dialog" aria-modal="true" aria-labelledby="sudo-title" onSubmit={handleSuperuserReauth}>
            <p className="dashboard-eyebrow">PROTECTED CONTROLS</p>
            <h2 id="sudo-title">Confirm superuser access</h2>
            <p>Confirm your password to open this workspace. The server keeps this confirmation in your session.</p>
            {authError && <div className="alert alert-error" role="alert">{authError}</div>}
            <label htmlFor="sudo-password">Password</label>
            <input id="sudo-password" type="password" autoComplete="current-password" required value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} />
            <div className="sudo-actions">
              <button type="button" className="btn" onClick={handleLogout}>Sign out</button>
              <button type="submit" disabled={authBusy} className="btn btn-primary">{authBusy ? 'Confirming…' : 'Confirm and continue'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

// --- SUBVIEWS & COMPONENTS ---

function ReportView({ currentUser }) {
  const [type, setType] = useState('bug')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [reports, setReports] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const refreshReports = useCallback(async () => {
    const response = await fetch('/api/reports')
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Could not load reports.')
    return data.reports || []
  }, [])

  useEffect(() => {
    let active = true
    refreshReports()
      .then((savedReports) => { if (active) setReports(savedReports) })
      .catch((requestError) => { if (active) setError(requestError.message) })
    return () => { active = false }
  }, [refreshReports])

  const submitReport = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, subject, description }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not submit your report.')
      setSubject('')
      setDescription('')
      setNotice('Your report was submitted.')
      setReports(await refreshReports())
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h2>Report or Recommend</h2>
        <p style={{ color: 'var(--text-muted)' }}>Report a bug or share an idea for improving TaskIT. Please avoid including passwords or other sensitive information.</p>
      </div>
      <form className="card" onSubmit={submitReport} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3>Send feedback</h3>
        {error && <p role="alert" style={{ color: '#ef4444', margin: 0 }}>{error}</p>}
        {notice && <p role="status" style={{ color: '#10b981', margin: 0 }}>{notice}</p>}
        <div>
          <label htmlFor="report-type">Type</label>
          <select id="report-type" value={type} onChange={(event) => setType(event.target.value)}>
            <option value="bug">Report a bug or problem</option>
            <option value="suggestion">Recommend a change</option>
          </select>
        </div>
        <div>
          <label htmlFor="report-subject">Subject</label>
          <input id="report-subject" maxLength="120" required style={{ color: '#000' }} value={subject} onChange={(event) => setSubject(event.target.value)} />
        </div>
        <div>
          <label htmlFor="report-description">Details</label>
          <textarea id="report-description" rows="5" maxLength="3000" required style={{ color: '#000' }} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What happened, what did you expect, and how can we reproduce it?" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit report'}</button>
      </form>

      <div className="card">
        <h3>{currentUser.role === 'superuser' ? 'Feedback from all companies' : currentUser.role === 'admin' ? 'Company feedback' : 'Your reports'}</h3>
        <div className="table-container" style={{ marginTop: 12 }}>
          <table>
            <thead><tr><th>Date</th><th>From</th>{currentUser.role === 'superuser' && <th>Company</th>}<th>Type</th><th>Subject</th><th>Details</th><th>Status</th></tr></thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.id}>
                  <td>{report.created_at}</td>
                  <td>{report.submitter_name}</td>
                  {currentUser.role === 'superuser' && <td>{report.company_name}</td>}
                  <td>{report.type === 'bug' ? 'Bug' : 'Suggestion'}</td>
                  <td>{report.subject}</td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{report.description}</td>
                  <td>{report.status}</td>
                </tr>
              ))}
              {reports.length === 0 && <tr><td colSpan={currentUser.role === 'superuser' ? 7 : 6}>No reports have been submitted yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function HelpView() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h2>Help & Workflows</h2>
        <p style={{ color: 'var(--text-muted)' }}>A guide to the main TaskIT processes. Menu items and controls depend on your account role.</p>
      </div>
      <div className="card">
        <h3>1. Sign in and access your company</h3>
        <ol>
          <li>Sign in using the email and password issued for your account.</li>
          <li>A worker creates an account using the registration serial for their company. A company admin reviews and approves the request before the worker can sign in.</li>
          <li>A new company admin may need to replace a temporary password before continuing. Superusers must confirm their password again before opening protected controls.</li>
        </ol>
      </div>
      <div className="card">
        <h3>2. Review the Dashboard</h3>
        <p>The Dashboard summarizes open and overdue work, finished jobs, revenue where permitted, and today’s assigned work. Today’s assignment list shows the worker or company admin, customer/company, task fee, location, time, and status. A worker only sees their own assignments and billing values may be hidden by their account permissions.</p>
      </div>
      <div className="card">
        <h3>3. Create and complete a task</h3>
        <ol>
          <li>Open <strong>Tasks</strong> and choose <strong>New Task</strong>. Add the work date, customer, location, fee, and optional assignee, time, priority, and notes.</li>
          <li>Open a job from its customer name to see its work order, update details, track time, add work notes or photos, manage parts, and collect a customer signature.</li>
          <li>Use one of the three task statuses: <strong>In Action</strong> for active work, <strong>Cancelled</strong> for a stopped job, or <strong>Finished</strong> when the work is done.</li>
          <li>Cancelled and Finished jobs leave the active Tasks page. Use the dedicated <strong>Cancelled Jobs</strong> and <strong>Finished Jobs</strong> buttons to open their separate pages.</li>
          <li>Task rows are numbered from 1 within each page. The Time column follows Date; an empty time means no scheduled start/end was entered.</li>
        </ol>
      </div>
      <div className="card">
        <h3>4. Work with customers, expenses, and your team</h3>
        <ul>
          <li><strong>Expenses</strong> records equipment and supplies, including quantities and cost information.</li>
          <li><strong>Team</strong> shows company accounts and, for authorized admins, worker approvals and password reset requests.</li>
          <li><strong>Settings</strong> contains account security and the controls allowed for your role.</li>
        </ul>
      </div>
      <div className="card">
        <h3>5. Report a problem or recommend a change</h3>
        <p>Open <strong>Report</strong>, choose Bug or Suggestion, enter a short subject and useful details, then submit. Include the steps that led to a bug and what you expected to happen. Do not include passwords, entrance codes, or private customer credentials. Company admins and superusers can review submissions from their company; workers can see their own submissions.</p>
      </div>
      <div className="card">
        <h3>6. Superuser database and usage tools</h3>
        <p>Only the superuser sees <strong>Database</strong> in the right side of the navigation. After recent password confirmation, the page provides SQLite table browsing, a SQL console, a safe database backup, and aggregate usage counts such as page views, logins, company accounts, and online sessions. An account is counted online when it has made an authenticated request within the last 10 minutes.</p>
      </div>
      <div className="card">
        <h3>Search shortcut</h3>
        <p>Press <strong>Ctrl+F</strong> (or <strong>⌘F</strong> on Mac) to open TaskIT’s search for tasks, customers, addresses, and workers.</p>
      </div>
      <div className="card">
        <h3>User story: from a new work order to a finished job</h3>
        <p>A company admin signs in and checks today’s assignments on the Dashboard. They open Tasks, create a job for a customer, enter the service location and task fee, set a date and time, and assign an available worker. The worker signs in, opens the job from Tasks, checks the customer and location, and starts the time tracker when work begins. During the visit, the worker records progress, adds any relevant photos or parts, and keeps the job marked In Action. After the work is complete, the worker records the final details, clocks out, and changes the status to Finished. The job moves to Finished Jobs so the active task list stays focused on ongoing work. If the assignment cannot proceed, the user marks it Cancelled and it moves to Cancelled Jobs instead. The admin can then review the finished job and fee, while either user can send a Report if the workflow needs correction or improvement.</p>
      </div>
    </div>
  )
}

function TaskDetailView({ task, currentUser: _currentUser, onBack, onRefresh }) {
  const [newChecklist, setNewChecklist] = useState('')
  const activeTimer = task.time_logs?.find((log) => !log.ended_at)
  const [signerName, setSignerName] = useState('')
  const [partName, setPartName] = useState('')
  const [partQty, setPartQty] = useState(1)
  const [partPrice, setPartPrice] = useState(0)

  const submitTaskRequest = async (url, options) => {
    try {
      await fetchJson(url, options)
      await onRefresh()
      return true
    } catch (error) {
      alert(error.message)
      return false
    }
  }

  // Status transitions
  const updateStatus = async (status) => {
    await submitTaskRequest(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
  }

  // SOP Checklist
  const addChecklistItem = async () => {
    if (!newChecklist.trim()) return
    const saved = await submitTaskRequest(`/api/tasks/${task.id}/checklists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newChecklist }),
    })
    if (saved) setNewChecklist('')
  }

  const toggleChecklist = async (itemId, completed) => {
    await submitTaskRequest(`/api/tasks/${task.id}/checklists/${itemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: !completed }),
    })
  }

  // Clock In / Out
  const clockIn = async () => {
    await submitTaskRequest(`/api/tasks/${task.id}/clock-in`, { method: 'POST' })
  }
  const clockOut = async () => {
    await submitTaskRequest(`/api/tasks/${task.id}/clock-out`, { method: 'POST' })
  }

  // GPS Check-in
  const captureGps = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(async (pos) => {
        const saved = await submitTaskRequest(`/api/tasks/${task.id}/checkin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        })
        if (saved) alert('GPS Coordinates logged!')
      }, (error) => alert(error.message))
    }
  }

  // Camera / Photo Upload
  const handlePhotoUpload = (e, kind = 'after') => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      await submitTaskRequest(`/api/tasks/${task.id}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, data_url: reader.result, caption: file.name }),
      })
    }
    reader.onerror = () => alert('Could not read the selected image.')
    reader.readAsDataURL(file)
  }

  // Add Part
  const addPart = async () => {
    if (!partName) return
    const saved = await submitTaskRequest(`/api/tasks/${task.id}/parts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_name: partName, quantity: partQty, unit_price: partPrice }),
    })
    if (saved) setPartName('')
  }

  // Digital Signature
  const saveSignature = async () => {
    if (!signerName) return alert('Please enter customer signer name')
    // Generate simple data SVG signature if canvas not present
    const canvas = document.getElementById('sig-canvas')
    const dataUrl = canvas ? canvas.toDataURL() : 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text y="35" font-family="cursive" font-size="24">' + encodeURIComponent(signerName) + '</text></svg>'
    const saved = await submitTaskRequest(`/api/tasks/${task.id}/signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature_data: dataUrl, signed_by: signerName }),
    })
    if (saved) alert('Signature captured!')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button className="btn" onClick={onBack}>← Back to Task List</button>
        <div style={{ display: 'flex', gap: 8 }}>
          <a href={`/api/tasks/${task.id}/invoice`} target="_blank" rel="noreferrer" className="btn btn-sm">🖨️ Print Work Order / Invoice</a>
          <button className="btn btn-sm" onClick={captureGps}>GPS Check-In</button>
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

        {/* Status controls */}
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
              Before Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => handlePhotoUpload(e, 'before')} />
            </label>
            <label className="btn btn-sm">
              After Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => handlePhotoUpload(e, 'after')} />
            </label>
            <label className="btn btn-sm">
              Receipt <input type="file" accept="image/*" hidden onChange={(e) => handlePhotoUpload(e, 'receipt')} />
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

export function DispatchView({ tasks, users: _users, onOpenTask }) {
  const [workload, setWorkload] = useState([])

  useEffect(() => {
    let active = true
    fetchJson('/api/dispatch/workload')
      .then((data) => { if (active) setWorkload(data.workload || []) })
      .catch((error) => console.error('Could not load dispatch workload:', error))
    return () => { active = false }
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

export function CrmView({ customers, onRefresh: _onRefresh, onNewCustomer }) {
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
    try {
      await fetchJson(`/api/inventory/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity }),
      })
      await onRefresh()
    } catch (error) {
      alert(error.message)
    }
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

export function QuotesView({ quotes, customers: _customers, onRefresh, onNewQuote }) {
  const convertQuote = async (id) => {
    try {
      await fetchJson(`/api/quotes/${id}/convert`, { method: 'POST' })
      alert('Converted directly to active task!')
      await onRefresh()
    } catch (error) {
      alert(error.message)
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

function DashboardAdminQueues({ workerRequests, passwordRequests, onRefresh }) {
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState('')
  const [temporaryCredential, setTemporaryCredential] = useState(null)

  const approveRequest = async (request) => {
    setBusyId(`worker-${request.id}`)
    setError('')
    setNotice('')
    try {
      await fetchJson(`/api/admin/worker-requests/${request.id}/approve`, { method: 'POST' })
      setNotice(`${request.name} approved.`)
      await onRefresh()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  const issuePassword = async (request) => {
    setBusyId(`password-${request.id}`)
    setError('')
    setNotice('')
    setTemporaryCredential(null)
    try {
      const data = await fetchJson(`/api/admin/password-reset-requests/${request.id}/issue`, { method: 'POST' })
      setTemporaryCredential({ name: request.name, email: request.email, password: data.temporaryPassword })
      setNotice('Temporary password issued. Copy it now; it will not be shown again.')
      await onRefresh()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  const copyTemporaryPassword = async () => {
    try {
      await copyText(temporaryCredential.password)
      setNotice('Temporary password copied. Share it privately; it is shown only once.')
    } catch (copyError) {
      setError(copyError.message)
    }
  }

  if (!workerRequests.length && !passwordRequests.length) return null

  return (
    <section className="dashboard-panel admin-action-queue" aria-label="Admin actions">
      <div className="dashboard-panel-head">
        <div><p className="dashboard-eyebrow">ADMIN ACTIONS</p><h2>Requests needing review</h2></div>
        <span className="dashboard-count">{workerRequests.length + passwordRequests.length}</span>
      </div>
      {error && <p role="alert" className="queue-message error-message">{error}</p>}
      {notice && <p role="status" className="queue-message">{notice}</p>}
      <div className="admin-queue-grid">
        {workerRequests.length > 0 && (
          <div className="admin-queue-group">
            <h3>Worker account requests <span>{workerRequests.length}</span></h3>
            {workerRequests.slice(0, 4).map((request) => (
              <div className="admin-queue-row" key={request.id}>
                <span><strong>{request.name}</strong><small>{request.email}</small></span>
                <button className="btn btn-sm btn-primary" type="button" disabled={Boolean(busyId)} onClick={() => approveRequest(request)}>{busyId === `worker-${request.id}` ? 'Approving…' : 'Approve'}</button>
              </div>
            ))}
          </div>
        )}
        {passwordRequests.length > 0 && (
          <div className="admin-queue-group">
            <h3>Password recovery <span>{passwordRequests.length}</span></h3>
            {passwordRequests.slice(0, 4).map((request) => (
              <div className="admin-queue-row" key={request.id}>
                <span><strong>{request.name}</strong><small>{request.email}</small></span>
                <button className="btn btn-sm btn-primary" type="button" disabled={Boolean(busyId)} onClick={() => issuePassword(request)}>{busyId === `password-${request.id}` ? 'Issuing…' : 'Issue temporary password'}</button>
              </div>
            ))}
          </div>
        )}
      </div>
      {temporaryCredential && (
        <div className="temporary-credential" role="status">
          <div><strong>{temporaryCredential.name}</strong><small>{temporaryCredential.email}</small></div>
          <code>{temporaryCredential.password}</code>
          <button type="button" className="btn btn-sm" onClick={copyTemporaryPassword}>Copy password</button>
          <small>Shown once. The worker must replace it at sign-in.</small>
        </div>
      )}
    </section>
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

function DatabaseInspector() {
  const [tables, setTables] = useState([])
  const [metrics, setMetrics] = useState(null)
  const [selectedTable, setSelectedTable] = useState('')
  const [tableData, setTableData] = useState(null)
  const [view, setView] = useState('data')
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('')
  const [sortDir, setSortDir] = useState('asc')
  const [tableRefresh, setTableRefresh] = useState(0)
  const [rowRefresh, setRowRefresh] = useState(0)
  const [loadingTables, setLoadingTables] = useState(true)
  const [loadingRows, setLoadingRows] = useState(true)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState(null)
  const [editorError, setEditorError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [savingRow, setSavingRow] = useState(false)
  const [sql, setSql] = useState('SELECT name, type FROM sqlite_master WHERE type = "table" ORDER BY name;')
  const [sqlResult, setSqlResult] = useState(null)
  const [sqlError, setSqlError] = useState('')
  const [sqlBusy, setSqlBusy] = useState(false)
  const [confirmWrite, setConfirmWrite] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [needsReauth, setNeedsReauth] = useState(false)
  const [reauthPassword, setReauthPassword] = useState('')
  const [reauthBusy, setReauthBusy] = useState(false)
  const [reauthError, setReauthError] = useState('')
  const pageSize = 25

  const requestJson = useCallback(async (url, options) => {
    const response = await fetch(url, options)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const requestError = new Error(data.error || `Request failed (${response.status}).`)
      requestError.code = data.code
      throw requestError
    }
    return data
  }, [])

  const showError = (requestError) => {
    if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') {
      setNeedsReauth(true)
      setReauthError('')
    } else {
      setError(requestError.message)
    }
  }

  useEffect(() => {
    let active = true
    requestJson('/api/admin/db/tables')
      .then((data) => {
        if (!active) return
        setTables(data.tables)
        setSelectedTable((current) => current || data.tables[0]?.name || '')
      })
      .catch((requestError) => {
        if (active) showError(requestError)
      })
      .finally(() => {
        if (active) setLoadingTables(false)
      })
    return () => { active = false }
  }, [requestJson, tableRefresh])

  useEffect(() => {
    let active = true
    requestJson('/api/admin/db/metrics')
      .then((data) => {
        if (active) setMetrics(data.metrics)
      })
      .catch((requestError) => {
        if (active) showError(requestError)
      })
    return () => { active = false }
  }, [requestJson, tableRefresh])

  useEffect(() => {
    if (!selectedTable || needsReauth) return undefined
    let active = true
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(page * pageSize),
      search,
      sortDir,
    })
    if (sortBy) params.set('sortBy', sortBy)
    requestJson(`/api/admin/db/tables/${encodeURIComponent(selectedTable)}?${params}`)
      .then((data) => {
        if (!active) return
        setTableData(data)
        if (data.total > 0 && page * pageSize >= data.total) {
          setPage(Math.max(0, Math.ceil(data.total / pageSize) - 1))
        }
      })
      .catch((requestError) => {
        if (active) showError(requestError)
      })
      .finally(() => {
        if (active) setLoadingRows(false)
      })
    return () => { active = false }
  }, [selectedTable, page, search, sortBy, sortDir, rowRefresh, needsReauth, requestJson])

  const beginRowsLoad = () => {
    setLoadingRows(true)
    setError('')
  }

  const refreshInspector = () => {
    setLoadingTables(true)
    beginRowsLoad()
    setRowRefresh((value) => value + 1)
    setTableRefresh((value) => value + 1)
  }

  const saveRow = async (row) => {
    setSavingRow(true)
    setEditorError('')
    try {
      const add = editor.mode === 'add'
      const url = add
        ? `/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows`
        : `/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(editor.row[tableData.primaryKey[0]]))}`
      await requestJson(url, {
        method: add ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row }),
      })
      setEditor(null)
      setEditorError('')
      refreshInspector()
    } catch (requestError) {
      if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') showError(requestError)
      else setEditorError(requestError.message)
    } finally {
      setSavingRow(false)
    }
  }

  const deleteRow = async () => {
    setSavingRow(true)
    setDeleteError('')
    try {
      await requestJson(
        `/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(deleteTarget.id))}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmDelete: true }),
        },
      )
      setDeleteTarget(null)
      setDeleteError('')
      refreshInspector()
    } catch (requestError) {
      if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') showError(requestError)
      else setDeleteError(requestError.message)
    } finally {
      setSavingRow(false)
    }
  }

  const runSql = async (event) => {
    event.preventDefault()
    setSqlError('')
    setSqlResult(null)
    setSqlBusy(true)
    try {
      const result = await requestJson('/api/admin/db/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, confirmWrite }),
      })
      setSqlResult(result)
      setConfirmWrite(false)
      if (result.type !== 'SELECT') refreshInspector()
    } catch (requestError) {
      if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') showError(requestError)
      else setSqlError(requestError.message)
    } finally {
      setSqlBusy(false)
    }
  }

  const downloadBackup = async () => {
    setBackupBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/db/backup')
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        const requestError = new Error(data.error || `Backup failed (${response.status}).`)
        requestError.code = data.code
        throw requestError
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'taskit-backup.sqlite'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (requestError) {
      showError(requestError)
    } finally {
      setBackupBusy(false)
    }
  }

  const reauthenticate = async (event) => {
    event.preventDefault()
    setReauthBusy(true)
    setReauthError('')
    try {
      await requestJson('/api/auth/reauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: reauthPassword }),
      })
      setReauthPassword('')
      setNeedsReauth(false)
      setTableRefresh((value) => value + 1)
    } catch (requestError) {
      setReauthError(requestError.message)
    } finally {
      setReauthBusy(false)
    }
  }

  const protectedTable = ['sessions', 'audit_log'].includes(selectedTable)
  const canEditRows = !protectedTable && tableData?.primaryKey.length === 1
  const pageCount = tableData ? Math.max(1, Math.ceil(tableData.total / pageSize)) : 1

  return (
    <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h3 style={{ margin: '0 0 6px' }}>Database Inspector</h3>
        <p style={{ color: 'var(--text-muted)', margin: 0 }}>Superuser-only tools for the application SQLite database. Sensitive fields are masked in the data grid.</p>
      </div>

      {metrics && (
        <div className="grid-cols-4">
          {[
            ['Website views', metrics.websiteViews],
            ['Logins', metrics.logins],
            ['Worker accounts', metrics.workerAccounts],
            ['Admin accounts', metrics.adminAccounts],
            ['Superuser accounts', metrics.superuserAccounts],
            ['Online accounts (10 min)', metrics.onlineAccounts],
            ['Active accounts', metrics.activeAccounts],
            ['Companies', metrics.companies],
            ['Total accounts', metrics.totalAccounts],
            ['Tasks', metrics.tasks],
          ].map(([label, value]) => (
            <div className="card" key={label}>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{label}</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 700, marginTop: 4 }}>{Number(value || 0).toLocaleString()}</div>
            </div>
          ))}
        </div>
      )}

      {needsReauth ? (
        <form className="card" onSubmit={reauthenticate} style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h4 style={{ margin: 0 }}>Confirm superuser access</h4>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>Database access requires a fresh password confirmation every 15 minutes.</p>
          {reauthError && <p role="alert" style={{ color: '#ef4444', margin: 0 }}>{reauthError}</p>}
          <input type="password" autoComplete="current-password" required value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={reauthBusy}>{reauthBusy ? 'Confirming…' : 'Confirm password'}</button>
        </form>
      ) : (
        <div className="db-inspector-layout" style={{ alignItems: 'start' }}>
          <aside className="card" style={{ padding: 12 }}>
            <button type="button" className="btn btn-sm" onClick={downloadBackup} disabled={backupBusy} style={{ width: '100%', justifyContent: 'center', marginBottom: 12 }}>
              {backupBusy ? 'Preparing backup…' : 'Download .sqlite Backup'}
            </button>
            <h4 style={{ margin: '8px 4px' }}>Tables {loadingTables ? '…' : `(${tables.length})`}</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 520, overflowY: 'auto' }}>
              {tables.map((table) => (
                <button
                  type="button"
                  key={table.name}
                  onClick={() => { beginRowsLoad(); setSelectedTable(table.name); setTableData(null); setPage(0); setSortBy(''); setSearch('') }}
                  className={`btn btn-sm ${selectedTable === table.name ? 'btn-primary' : ''}`}
                  style={{ width: '100%', justifyContent: 'space-between', textAlign: 'left' }}
                >
                  <span>{table.name}</span><span>{table.rowCount}</span>
                </button>
              ))}
              {loadingTables && <small style={{ color: 'var(--text-muted)' }}>Loading tables…</small>}
            </div>
          </aside>

          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8, borderBottom: '1px solid var(--border-color)' }}>
              {['data', 'sql'].map((tab) => (
                <button
                  type="button"
                  key={tab}
                  onClick={() => setView(tab)}
                  style={{
                    padding: '9px 10px',
                    color: view === tab ? 'var(--text-main)' : 'var(--text-muted)',
                    background: 'transparent',
                    border: 0,
                    borderBottom: view === tab ? '2px solid var(--brand-color)' : '2px solid transparent',
                    cursor: 'pointer',
                  }}
                >
                  {tab === 'data' ? 'Data Grid' : 'SQL Console'}
                </button>
              ))}
            </div>

            {error && <p role="alert" style={{ color: '#ef4444', margin: 0 }}>{error}</p>}

            {view === 'data' ? (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <h4 style={{ margin: '0 0 4px' }}>{selectedTable || 'Select a table'}</h4>
                    {tableData && <small style={{ color: 'var(--text-muted)' }}>{tableData.total} rows · {tableData.columns.length} columns</small>}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input aria-label="Search table rows" placeholder="Search rows…" style={{ color: '#000' }} value={search} onChange={(event) => { beginRowsLoad(); setSearch(event.target.value); setPage(0) }} />
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditorError(''); setEditor({ mode: 'add', row: {} }) }} disabled={!selectedTable || protectedTable}>Add Row</button>
                  </div>
                </div>

                {tableData && (
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                    Schema: {tableData.columns.map((column) => `${column.name} ${column.type || 'ANY'}${column.pk ? ' · PK' : ''}${column.notnull ? ' · required' : ''}`).join(' | ')}
                  </div>
                )}

                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        {tableData?.columns.map((column) => (
                          <th key={column.name}>
                            <button
                              type="button"
                              disabled={/password_hash|serial_hash|token_hash|reset_token_hash|totp_secret|secret/i.test(column.name)}
                              onClick={() => {
                                beginRowsLoad()
                                setSortDir((direction) => sortBy === column.name && direction === 'asc' ? 'desc' : 'asc')
                                setSortBy(column.name)
                              }}
                              style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer' }}
                            >
                              {column.name}{sortBy === column.name ? ` ${sortDir === 'asc' ? '↑' : '↓'}` : ''}
                            </button>
                          </th>
                        ))}
                        {canEditRows && <th>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {tableData?.rows.map((row, rowIndex) => {
                        const primaryKey = tableData.primaryKey[0]
                        return (
                          <tr key={String(row[primaryKey] ?? rowIndex)}>
                            {tableData.columns.map((column) => (
                              <td key={column.name} style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>
                                {row[column.name] === null ? <span style={{ color: 'var(--text-muted)' }}>NULL</span> : String(row[column.name] ?? '')}
                              </td>
                            ))}
                            {canEditRows && (
                              <td>
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button type="button" className="btn btn-sm" onClick={() => { setEditorError(''); setEditor({ mode: 'edit', row }) }}>Edit</button>
                                  <button type="button" className="btn btn-sm" onClick={() => { setDeleteError(''); setDeleteTarget({ id: row[primaryKey], label: String(row[primaryKey]) }) }}>Delete</button>
                                </div>
                              </td>
                            )}
                          </tr>
                        )
                      })}
                      {!loadingRows && tableData?.rows.length === 0 && (
                        <tr><td colSpan={(tableData?.columns.length || 1) + (canEditRows ? 1 : 0)}>No rows found.</td></tr>
                      )}
                      {loadingRows && <tr><td colSpan={(tableData?.columns.length || 1) + (canEditRows ? 1 : 0)}>Loading rows…</td></tr>}
                    </tbody>
                  </table>
                </div>

                {tableData && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <small style={{ color: 'var(--text-muted)' }}>
                      {tableData.total === 0 ? 0 : page * pageSize + 1}–{Math.min((page + 1) * pageSize, tableData.total)} of {tableData.total}
                    </small>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn btn-sm" disabled={page === 0 || loadingRows} onClick={() => { beginRowsLoad(); setPage((value) => Math.max(0, value - 1)) }}>Previous</button>
                      <span style={{ alignSelf: 'center' }}>{page + 1} / {pageCount}</span>
                      <button type="button" className="btn btn-sm" disabled={page + 1 >= pageCount || loadingRows} onClick={() => { beginRowsLoad(); setPage((value) => value + 1) }}>Next</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <form onSubmit={runSql} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: 0, color: 'var(--text-muted)' }}>SELECT results can include sensitive values when explicitly requested. SQL statements and outcomes are audited. Writes require confirmation; only SELECT, INSERT, UPDATE, DELETE, and ALTER are supported.</p>
                <textarea aria-label="SQL query" rows="8" value={sql} onChange={(event) => setSql(event.target.value)} style={{ width: '100%', padding: 10, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)', fontFamily: 'monospace' }} />
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="checkbox" checked={confirmWrite} onChange={(event) => setConfirmWrite(event.target.checked)} />
                  Confirm write statements (INSERT, UPDATE, DELETE, ALTER)
                </label>
                <div><button type="submit" className="btn btn-primary" disabled={sqlBusy}>{sqlBusy ? 'Running…' : 'Run SQL'}</button></div>
                {sqlError && <p role="alert" style={{ color: '#ef4444', margin: 0 }}>{sqlError}</p>}
                {sqlResult && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <small style={{ color: 'var(--text-muted)' }}>
                      {sqlResult.type === 'SELECT' ? `${sqlResult.rowCount} rows returned` : `${sqlResult.changes} row(s) affected`} · {sqlResult.durationMs} ms
                      {sqlResult.truncated ? ' · showing first 500 rows' : ''}
                    </small>
                    {sqlResult.type === 'SELECT' && sqlResult.columns.length > 0 && (
                      <div className="table-container">
                        <table>
                          <thead><tr>{sqlResult.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                          <tbody>
                            {sqlResult.rows.map((row, index) => (
                              <tr key={index}>{sqlResult.columns.map((column) => <td key={column} style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{row[column] === null ? 'NULL' : String(row[column] ?? '')}</td>)}</tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      )}

      {editor && tableData && (
        <DatabaseRowModal
          mode={editor.mode}
          row={editor.row}
          columns={tableData.columns}
          error={editorError}
          onClose={() => { setEditor(null); setEditorError('') }}
          onSave={saveRow}
          saving={savingRow}
        />
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => { setDeleteTarget(null); setDeleteError('') }}>
          <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="db-delete-title" onClick={(event) => event.stopPropagation()}>
            <h3 id="db-delete-title">Delete database row?</h3>
            <p>This permanently deletes row {deleteTarget.label} from <strong>{selectedTable}</strong>. Related records may also be removed by SQLite foreign-key rules.</p>
            {deleteError && <p role="alert" style={{ color: '#ef4444' }}>{deleteError}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => { setDeleteTarget(null); setDeleteError('') }} disabled={savingRow}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={deleteRow} disabled={savingRow}>{savingRow ? 'Deleting…' : 'Delete Row'}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function DatabaseRowModal({ mode, row, columns, error, onClose, onSave, saving }) {
  const editableColumns = columns.filter((column) => (
    !(mode === 'edit' && column.pk)
    && !/password_hash|serial_hash|token_hash|reset_token_hash|totp_secret|secret/i.test(column.name)
    && !String(column.type || '').toUpperCase().includes('BLOB')
  ))
  const [values, setValues] = useState(() => Object.fromEntries(
    editableColumns.map((column) => [column.name, row[column.name] == null ? '' : String(row[column.name])]),
  ))

  const submit = (event) => {
    event.preventDefault()
    const result = {}
    for (const column of editableColumns) {
      const value = values[column.name] ?? ''
      if (mode === 'add' && value === '') continue
      if (value === '' && !column.notnull) {
        result[column.name] = null
      } else if (/(INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/i.test(column.type || '')) {
        const numeric = Number(value)
        if (!Number.isFinite(numeric)) {
          event.currentTarget.elements.namedItem(column.name)?.focus()
          return
        }
        result[column.name] = numeric
      } else {
        result[column.name] = value
      }
    }
    onSave(result)
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="db-row-title" onClick={(event) => event.stopPropagation()}>
        <h3 id="db-row-title">{mode === 'add' ? 'Add database row' : 'Edit database row'}</h3>
        {error && <p role="alert" style={{ color: '#ef4444' }}>{error}</p>}
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
          {editableColumns.map((column) => (
            <label key={column.name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span>{column.name}{column.notnull && !column.dflt_value && mode === 'add' ? ' *' : ''} <small style={{ color: 'var(--text-muted)' }}>{column.type || 'ANY'}</small></span>
              <input
                name={column.name}
                type={/(INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/i.test(column.type || '') ? 'number' : 'text'}
                step={/(REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/i.test(column.type || '') ? 'any' : undefined}
                required={Boolean(mode === 'add' && column.notnull && !column.dflt_value)}
                value={values[column.name]}
                onChange={(event) => setValues((current) => ({ ...current, [column.name]: event.target.value }))}
                style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }}
              />
            </label>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : mode === 'add' ? 'Add Row' : 'Save Changes'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function CompanyManagement() {
  const [companies, setCompanies] = useState([])
  const [form, setForm] = useState({ companyName: '', adminName: '', adminUsername: '', adminEmail: '' })
  const [credentials, setCredentials] = useState(null)
  const [rotatedSerial, setRotatedSerial] = useState(null)
  const [serialRotationTarget, setSerialRotationTarget] = useState(null)
  const [copyNotice, setCopyNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadCompanies = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/companies')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not load companies.')
      setCompanies(data.companies)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetch('/api/admin/companies')
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Could not load companies.')
        return data.companies
      })
      .then((data) => {
        if (active) setCompanies(data)
      })
      .catch((requestError) => {
        if (active) setError(requestError.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const createCompany = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setCredentials(null)
    try {
      const response = await fetch('/api/admin/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not create company.')
      setCredentials(data)
      setForm({ companyName: '', adminName: '', adminUsername: '', adminEmail: '' })
      await loadCompanies()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const rotateSerial = async (company) => {
    setBusy(true)
    setError('')
    setRotatedSerial(null)
    try {
      const response = await fetch(`/api/admin/companies/${encodeURIComponent(String(company.id))}/serial`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not rotate the company serial.')
      setRotatedSerial({ id: company.id, name: company.name, serial: data.serial })
      setSerialRotationTarget(null)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const copyCompanyInvite = async (kind, serialValue) => {
    try {
      if (kind === 'admin' && credentials) {
        await copyText([
          'TaskIT Admin Invite',
          `App URL: ${window.location.origin}`,
          `Company: ${credentials.company.name}`,
          `Admin email: ${credentials.admin.email}`,
          `Username: ${credentials.admin.username}`,
          `One-time temporary password: ${credentials.temporaryPassword}`,
          'This temporary password is shown only once. Change it at first sign-in.',
        ].join('\n'))
        setCopyNotice('Admin invite copied. The temporary password is visible only once; share it privately.')
      }
      if (kind === 'worker' && serialValue) {
        await copyText([
          'TaskIT Worker Invite',
          `App URL: ${window.location.origin}`,
          `Workspace registration serial: ${serialValue}`,
          'A Client Admin must approve each worker registration.',
        ].join('\n'))
        setCopyNotice('Worker invite copied. Share the serial privately.')
      }
    } catch (copyError) {
      setError(copyError.message)
    }
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h3 style={{ margin: '0 0 6px' }}>Client companies</h3>
        <p style={{ color: 'var(--text-muted)', margin: 0 }}>
          Each company has a separate workspace, a first company admin, and its own worker registration serial.
          Share temporary passwords and serials privately; workers still need company-admin approval.
        </p>
      </div>
      {error && <p role="alert" style={{ color: '#ef4444', margin: 0 }}>{error}</p>}
      {copyNotice && <p className="copy-toast" role="status">{copyNotice}</p>}

      <form onSubmit={createCompany} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, alignItems: 'end' }}>
        <label>Company name<input required minLength="2" maxLength="100" style={{ color: '#000' }} value={form.companyName} onChange={(event) => setForm((value) => ({ ...value, companyName: event.target.value }))} /></label>
        <label>First admin name<input required minLength="2" maxLength="100" style={{ color: '#000' }} value={form.adminName} onChange={(event) => setForm((value) => ({ ...value, adminName: event.target.value }))} /></label>
        <label>First admin username<input required minLength="3" maxLength="32" pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}" style={{ color: '#000' }} value={form.adminUsername} onChange={(event) => setForm((value) => ({ ...value, adminUsername: event.target.value }))} /></label>
        <label>First admin email<input type="email" required style={{ color: '#000' }} value={form.adminEmail} onChange={(event) => setForm((value) => ({ ...value, adminEmail: event.target.value }))} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create company'}</button>
      </form>

      {credentials && (
        <div className="card" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <strong>{credentials.company.name} is ready</strong>
          <span>Admin: {credentials.admin.name} ({credentials.admin.email})</span>
          <span>Username: <strong>{credentials.admin.username}</strong></span>
          <label>Temporary admin password<code style={{ display: 'block', overflowWrap: 'anywhere', padding: 8, background: 'var(--bg-elevated)' }}>{credentials.temporaryPassword}</code></label>
          <label>Worker registration serial<code style={{ display: 'block', overflowWrap: 'anywhere', padding: 8, background: 'var(--bg-elevated)' }}>{credentials.serial}</code></label>
          <div className="invite-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => copyCompanyInvite('admin')}>Copy Admin Invite</button>
            <button type="button" className="btn btn-sm" onClick={() => copyCompanyInvite('worker', credentials.serial)}>Copy Worker Invite</button>
          </div>
          <small style={{ color: 'var(--text-muted)' }}>The temporary password and serial are shown only now. The admin must change the password at first sign-in.</small>
        </div>
      )}

      {rotatedSerial && (
        <div className="card" role="status">
          <strong>{rotatedSerial.name} — new worker registration serial</strong>
          <code style={{ display: 'block', overflowWrap: 'anywhere', padding: 8, marginTop: 8, background: 'var(--bg-elevated)' }}>{rotatedSerial.serial}</code>
          <small style={{ color: 'var(--text-muted)' }}>Shown only now. The previous serial is invalid.</small>
          <button type="button" className="btn btn-sm" onClick={() => copyCompanyInvite('worker', rotatedSerial.serial)}>Copy Worker Invite</button>
        </div>
      )}

      <div className="table-container">
        <table>
          <thead><tr><th>Company</th><th>Accounts</th><th>Admins</th><th>Worker serial</th></tr></thead>
          <tbody>
            {companies.map((company) => (
              <tr key={company.id}>
                <td>{company.name}</td>
                <td>{company.user_count}</td>
                <td>{company.admin_count}</td>
                <td><button type="button" className="btn btn-sm" disabled={busy || !company.active} onClick={() => setSerialRotationTarget(company)}>Rotate serial</button></td>
              </tr>
            ))}
            {!loading && companies.length === 0 && <tr><td colSpan="4">No companies found.</td></tr>}
            {loading && <tr><td colSpan="4">Loading companies…</td></tr>}
          </tbody>
        </table>
      </div>
      {serialRotationTarget && (
        <div className="modal-overlay" onClick={() => setSerialRotationTarget(null)}>
          <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="company-serial-dialog-title" onClick={(event) => event.stopPropagation()}>
            <h3 id="company-serial-dialog-title">Rotate {serialRotationTarget.name}'s serial?</h3>
            <p>The existing serial will immediately stop working for new worker registrations. Workers who already registered are not affected.</p>
            <div className="sudo-actions">
              <button type="button" className="btn" onClick={() => setSerialRotationTarget(null)} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => rotateSerial(serialRotationTarget)} disabled={busy}>{busy ? 'Rotating…' : 'Rotate serial'}</button>
            </div>
          </div>
        </div>
      )}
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
  const [confirmSerialRotation, setConfirmSerialRotation] = useState(false)
  const [copyNotice, setCopyNotice] = useState('')

  const saveSettings = async () => {
    try {
      await fetchJson('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_name: companyName, brand_color: brandColor, webhook_url: webhookUrl }),
      })
      alert('Settings saved!')
      await onRefresh()
    } catch (error) {
      alert(error.message)
    }
  }

  const startTotp = async () => {
    try {
      setTotpSetup(await fetchJson('/api/auth/2fa/setup', { method: 'POST' }))
    } catch (error) {
      alert(error.message)
    }
  }

  const confirmTotp = async () => {
    try {
      await fetchJson('/api/auth/2fa/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpVerifyCode }),
      })
      alert('2FA enabled successfully!')
      setTotpSetup(null)
      await onRefresh()
    } catch (error) {
      alert(error.message)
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
      setConfirmSerialRotation(false)
    } catch (error) {
      setSerialError(error.message)
    } finally {
      setSerialBusy(false)
    }
  }

  const copyWorkspaceInvite = async () => {
    try {
      await copyText([
        'TaskIT Worker Invite',
        `App URL: ${window.location.origin}`,
        `Workspace registration serial: ${companySerial}`,
        'A Client Admin must approve each worker registration.',
      ].join('\n'))
      setCopyNotice('Worker invite copied. Share the serial privately.')
    } catch (error) {
      setSerialError(error.message)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <h2>System Settings & Hardening</h2>

      {/* 2FA Card */}
      <div className="card">
        <h3>Two-Factor Authentication (TOTP)</h3>
        {currentUser.totp_enabled ? (
          <p style={{ color: '#10b981' }}>2FA is active on your account.</p>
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
          {copyNotice && <p className="copy-toast" role="status">{copyNotice}</p>}
          {companySerial && <code style={{ overflowWrap: 'anywhere', padding: 10, background: 'var(--bg-elevated)' }}>{companySerial}</code>}
          <div className="invite-actions">
          <button type="button" className="btn btn-primary" disabled={serialBusy} onClick={() => companySerial ? setConfirmSerialRotation(true) : rotateCompanySerial()}>
            {serialBusy ? 'Generating…' : companySerial ? 'Rotate company serial' : 'Generate company serial'}
          </button>
          {companySerial && <button type="button" className="btn" onClick={copyWorkspaceInvite}>Copy Worker Invite</button>}
          </div>
          {companySerial && <small style={{ color: 'var(--text-muted)' }}>This value is shown only once in this session. Generate a new serial if it is lost.</small>}
        </div>
      )}
      {currentUser.role === 'superuser' && <CompanyManagement />}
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
                {auditLogs.length === 0 && <tr><td colSpan={4}>No audit logs found.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {confirmSerialRotation && (
        <div className="modal-overlay" onClick={() => setConfirmSerialRotation(false)}>
          <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="workspace-serial-dialog-title" onClick={(event) => event.stopPropagation()}>
            <h3 id="workspace-serial-dialog-title">Rotate the workspace serial?</h3>
            <p>The existing serial will immediately stop working for new worker registrations. Workers who already registered are not affected.</p>
            <div className="sudo-actions">
              <button type="button" className="btn" onClick={() => setConfirmSerialRotation(false)} disabled={serialBusy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={rotateCompanySerial} disabled={serialBusy}>{serialBusy ? 'Rotating…' : 'Rotate serial'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// --- FORM MODALS ---

function NewTaskModal({ users, customers: _customers, onClose, onCreated }) {
  const [customer, setCustomer] = useState('')
  const [location, setLocation] = useState('')
  const [date, setDate] = useState(DEFAULT_TASK_DATE)
  const [scheduledStart, setScheduledStart] = useState('')
  const [scheduledEnd, setScheduledEnd] = useState('')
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
          scheduled_start: scheduledStart,
          scheduled_end: scheduledEnd,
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
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ flex: 1 }}>Start time<input type="time" value={scheduledStart} onChange={(e) => setScheduledStart(e.target.value)} /></label>
            <label style={{ flex: 1 }}>End time<input type="time" value={scheduledEnd} onChange={(e) => setScheduledEnd(e.target.value)} /></label>
          </div>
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
    try {
      await fetchJson('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, phone, billing_address: billingAddress }),
      })
      onCreated()
    } catch (error) {
      alert(error.message)
    }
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
    try {
      await fetchJson('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, quantity, unit_cost: unitCost, purchased_by: purchasedBy }),
      })
      onCreated()
    } catch (error) {
      alert(error.message)
    }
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
    try {
      await fetchJson('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          customer_id: customerId ? Number(customerId) : null,
          items: [{ desc: itemDesc, qty: 1, price: itemPrice }],
        }),
      })
      onCreated()
    } catch (error) {
      alert(error.message)
    }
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
          <input type="number" required min="0" max="1000000" step="0.01" placeholder="Estimated Price ($)" value={itemPrice} onChange={(e) => setItemPrice(Number(e.target.value))} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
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
    try {
      await fetchJson('/api/users', {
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
      onCreated()
    } catch (error) {
      alert(error.message)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Add Team Member</h3>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          <input type="text" required placeholder="Full Name" value={name} onChange={(e) => setName(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="email" required placeholder="Work Email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
          <input type="password" required minLength="12" maxLength="200" placeholder="Initial Password (min 12 chars)" value={password} onChange={(e) => setPassword(e.target.value)} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border-color)' }} />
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
