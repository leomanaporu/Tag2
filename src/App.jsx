import React, { lazy, Suspense, useCallback, useState, useEffect } from 'react'
import taskitLogo from './assets/taskit-logo.jpg'
import './taskit-ui.css'
import { useToast } from './components/Toast.jsx'
import HelpView from './views/HelpView.jsx'
import ReportView from './views/ReportView.jsx'
import InventoryView from './views/InventoryView.jsx'
import TeamView from './views/TeamView.jsx'
import TaskDetailView from './views/TaskDetailView.jsx'
import SettingsView from './views/SettingsView.jsx'
import { NewTaskModal, NewCustomerModal, NewInventoryModal, NewQuoteModal, NewUserModal } from './components/NewModals.jsx'

const LazyDatabaseInspector = lazy(() => import('./views/DatabaseInspector.jsx'))

function ViewFallback({ label = 'LoadingÃ¢â‚¬Â¦' }) {
  return <section className="card view-skeleton" role="status" aria-label={label}><div className="view-skeleton-line" /><div className="view-skeleton-line short" /><div className="view-skeleton-block" /></section>
}

function Icon({ name, size = 18 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{ICON_PATHS[name]}</svg>
}

const fetchJson = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`)
  return data
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(null)
  const [settings, setSettings] = useState({})
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(null)
  const [syncAgeMinutes, setSyncAgeMinutes] = useState(0)
  const [taskToday] = useState(() => {
    const date = new Date()
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  })
  const [activeTab, setActiveTab] = useState('tasks')
  const [theme, setTheme] = useState(() => {
    const storedTheme = localStorage.getItem('taskit_theme')
    if (storedTheme === 'dark' || storedTheme === 'light' || storedTheme === 'high-contrast') return storedTheme
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  })
  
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
  const [taskQuickFilter, setTaskQuickFilter] = useState('all')
  const [taskSummaryFilter, setTaskSummaryFilter] = useState(null)
  const [selectedRowId, setSelectedRowId] = useState(null)
  const [assignmentValue, setAssignmentValue] = useState('')
  const [taskActionError, setTaskActionError] = useState('')
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const showToast = useToast()
  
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
  const [isOnline, setIsOnline] = useState(navigator.onLine)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('taskit_theme', theme)
    const themeMeta = document.querySelector('meta[name="theme-color"]')
    if (themeMeta) themeMeta.setAttribute('content', theme === 'light' ? '#F5F5F6' : theme === 'high-contrast' ? '#000000' : '#0B0B0D')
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

  // Ctrl/Cmd+K global search, Escape closes task details.
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
      if (e.key === 'Escape') {
        setSelectedRowId(null)
        setUserMenuOpen(false)
        setSearchOpen(false)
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
          if (window.location.pathname === '/login') window.history.replaceState(null, '', '/app')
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
    setLastSyncedAt(Date.now())
    setDataLoading(false)
  }, [currentUser, superuserVerified])

  useEffect(() => {
    Promise.resolve().then(refreshData)
  }, [refreshData])

  useEffect(() => {
    if (!lastSyncedAt) return undefined
    const updateSyncAge = () => setSyncAgeMinutes(Math.floor((Date.now() - lastSyncedAt) / 60000))
    const timer = window.setInterval(updateSyncAge, 60000)
    return () => window.clearInterval(timer)
  }, [lastSyncedAt])

  const selectedTaskId = selectedTask?.id
  const pendingAdminCount = currentUser?.role === 'admin' ? workerRequests.length + passwordRequests.length : 0
  const confirmationMinutesLeft = superuserConfirmedAt
    ? Math.max(0, Math.ceil((15 * 60 * 1000 - (confirmationClock - superuserConfirmedAt)) / 60000))
    : null
  const openJobs = tasks.filter((task) => !['Finished', 'Cancelled'].includes(task.status))
  const overdueJobs = openJobs
    .filter((task) => task.date < DEFAULT_TASK_DATE)
    .sort((first, second) => first.date.localeCompare(second.date))
  const taskSummaryCards = [
    { id: 'today', label: 'Scheduled today', value: openJobs.filter((task) => task.date === taskToday).length, tone: 'scheduled' },
    { id: 'unassigned', label: 'Need a technician', value: openJobs.filter((task) => !task.assigned_to && !task.assignee).length, tone: 'technician' },
    { id: 'progress', label: 'In progress', value: openJobs.filter((task) => task.status === 'In Action').length, tone: 'progress' },
    { id: 'overdue', label: 'Overdue', value: openJobs.filter((task) => task.date < taskToday).length, tone: 'overdue' },
  ]
  const selectedRow = tasks.find((task) => task.id === selectedRowId)
  const taskRows = tasks.filter((task) => {
    const matchesPage = taskPage === 'active'
      ? !['Finished', 'Cancelled'].includes(task.status)
      : task.status === (taskPage === 'cancelled' ? 'Cancelled' : 'Finished')
    if (!matchesPage) return false
    if (taskSummaryFilter === 'today' && task.date !== taskToday) return false
    if (taskSummaryFilter === 'unassigned' && (task.assigned_to || task.assignee)) return false
    if (taskSummaryFilter === 'progress' && task.status !== 'In Action') return false
    if (taskSummaryFilter === 'overdue' && !(task.date < taskToday)) return false
    if (taskQuickFilter === 'today' && task.date !== taskToday) return false
    if (taskQuickFilter === 'unassigned' && (task.assigned_to || task.assignee)) return false
    if (taskQuickFilter === 'urgent' && task.priority !== 'Urgent') return false
    return true
  }).sort((first, second) => first.date.localeCompare(second.date) || (first.scheduled_start || '').localeCompare(second.scheduled_start || ''))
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
      if (window.location.pathname === '/login') window.history.replaceState(null, '', '/app')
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
      showToast(error.message, 'error')
    } finally {
      if (window.location.pathname === '/app' || window.location.pathname.startsWith('/app/')) {
        window.history.replaceState(null, '', '/login')
      }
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
      showToast(error.message, 'error')
    }
  }

  const updateTaskFields = async (id, fields) => {
    setTaskActionError('')
    try {
      await fetchJson(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      })
      await refreshData()
      return true
    } catch (error) {
      setTaskActionError(error.message)
      return false
    }
  }

  const selectTaskRow = (task) => {
    setSelectedRowId(task.id)
    setAssignmentValue(String(task.assigned_to || task.assignee?.id || ''))
    setTaskActionError('')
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
              <span className="registration-pending-mark" aria-hidden="true">Ã¢Å“â€œ</span>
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
                    placeholder="Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢Ã¢â‚¬Â¢"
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
              {authBusy ? 'Please waitÃ¢â‚¬Â¦' : authMode === 'forgot' ? 'Request password help' : authMode === 'join' ? 'Submit for approval' : needsTotp ? 'Verify code' : needsCompanySerial ? 'Verify company serial' : 'Sign in'}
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
              {passwordCriteria.map(([label, passed]) => <li key={label} className={passed ? 'passed' : ''}><span aria-hidden="true">{passed ? 'Ã¢Å“â€œ' : 'Ã¢â€”â€¹'}</span>{label}</li>)}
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

  const navigation = [
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'tasks', label: 'Tasks', icon: 'tasks' },
    { id: 'inventory', label: 'Expenses', icon: 'expenses' },
    { id: 'team', label: 'Team', icon: 'team' },
    { id: 'report', label: 'Reports', icon: 'reports' },
  ]

  return (
    <div className="taskit-shell">
      <aside className="taskit-sidebar">
        <div className="sidebar-brand">
          <img src={taskitLogo} alt="TaskIT" />
          <div><strong>TaskIT</strong><span>Owner workspace</span></div>
        </div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button key={item.id} type="button" className={`sidebar-link ${activeTab === item.id ? 'active' : ''}`} aria-current={activeTab === item.id ? 'page' : undefined} onClick={() => { setActiveTab(item.id); setSelectedTask(null); setSelectedRowId(null); if (item.id === 'tasks') setTaskPage('active') }}>
              <Icon name={item.icon} /><span>{item.label}</span>
              {item.id === 'team' && pendingAdminCount > 0 && <span className="nav-count" aria-label={`${pendingAdminCount} pending admin actions`}>{pendingAdminCount}</span>}
            </button>
          ))}
        </nav>
        <button type="button" className={`sidebar-link sidebar-settings ${activeTab === 'settings' ? 'active' : ''}`} aria-current={activeTab === 'settings' ? 'page' : undefined} onClick={() => { setActiveTab('settings'); setSelectedTask(null); setSelectedRowId(null) }}><Icon name="settings" /><span>Settings</span></button>
        <div className="sidebar-account">
          <button type="button" className="account-trigger" aria-expanded={userMenuOpen} aria-label={`Account menu for ${currentUser.name}`} onClick={() => setUserMenuOpen((open) => !open)}>
            <span className="account-avatar">{currentUser.name?.[0]?.toUpperCase()}</span>
            <span className="account-name"><strong>{currentUser.name}</strong><small>{currentUser.role}</small></span>
            <Icon name="chevron" size={16} />
          </button>
          <span className="sync-indicator" aria-live="polite">{!isOnline ? 'Offline' : dataLoading ? 'SyncingÃ¢â‚¬Â¦' : lastSyncedAt ? `Synced ${syncAgeMinutes}m ago` : 'Not synced yet'}</span>
          {userMenuOpen && <div className="user-menu">
            <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('settings') }}><Icon name="settings" size={16} />Settings</button>
            <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('help') }}><Icon name="help" size={16} />Help &amp; workflows</button>
            {currentUser.role === 'superuser' && <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('database') }}><Icon name="database" size={16} />Database</button>}
            {currentUser.role === 'superuser' && superuserVerified && confirmationMinutesLeft !== null && <span className={`sudo-session-indicator ${confirmationMinutesLeft ? '' : 'expired'}`} role="status">{confirmationMinutesLeft ? `Database confirmed Ã‚Â· ${confirmationMinutesLeft}m` : 'Database confirmation may need renewal'}</span>}
            <button type="button" onClick={handleLogout}>Sign out</button>
          </div>}
        </div>
      </aside>

      <div className="taskit-main-area">
        <header className="taskit-topbar">
          <label className="global-search" aria-label="Search tasks, customers, and team">
            <Icon name="search" />
            <input type="search" placeholder="Search tasks, customers, team..." value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onFocus={() => setSearchOpen(true)} onClick={() => setSearchOpen(true)} />
            <kbd>Ctrl K</kbd>
          </label>
          <div className="topbar-actions">
            <button type="button" className="icon-button notification-button" aria-label={`Notifications, ${notifications.filter((item) => !item.is_read).length} unread`} onClick={async () => {
              try {
                await fetchJson('/api/notifications/read-all', { method: 'POST' })
                setNotifications(notifications.map((item) => ({ ...item, is_read: 1 })))
              } catch (error) { showToast(error.message, 'error') }
            }}><Icon name="bell" />{notifications.some((item) => !item.is_read) && <span className="notification-count">{notifications.filter((item) => !item.is_read).length}</span>}</button>
            <button type="button" className="btn btn-primary new-task-button" onClick={() => setShowNewTaskModal(true)}><Icon name="plus" size={17} /><span>New task</span></button>
            <button type="button" className="mobile-account-button" aria-label="Open account menu" aria-expanded={userMenuOpen} onClick={() => setUserMenuOpen((open) => !open)}>{currentUser.name?.[0]?.toUpperCase()}</button>
            {userMenuOpen && <div className="mobile-user-menu">
              <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('settings') }}>Settings</button>
              <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('help') }}>Help &amp; workflows</button>
              {currentUser.role === 'superuser' && <button type="button" onClick={() => { setUserMenuOpen(false); setActiveTab('database') }}>Database</button>}
              {currentUser.role === 'superuser' && superuserVerified && confirmationMinutesLeft !== null && <span className={`sudo-session-indicator ${confirmationMinutesLeft ? '' : 'expired'}`} role="status">{confirmationMinutesLeft ? `Database confirmed Ã‚Â· ${confirmationMinutesLeft}m` : 'Database confirmation may need renewal'}</span>}
              <button type="button" onClick={handleLogout}>Sign out</button>
            </div>}
          </div>
        </header>

      <main className="app-main">
        {dataLoading && <p className="data-status" role="status">Loading workspace dataÃ¢â‚¬Â¦</p>}
        {dataError && <div className="data-error" role="alert"><span>{dataError}</span><button type="button" className="btn btn-sm" onClick={refreshData}>Retry</button></div>}
        {/* DASHBOARD */}
        {activeTab === 'dashboard' && kpis && (
          <div className="dashboard-view">
            <header className="dashboard-intro">
              <div>
                <p className="dashboard-eyebrow">{new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${DEFAULT_TASK_DATE}T12:00:00`))} <span>/</span> OPERATIONS</p>
                <h1>Today at a glance</h1>
                <p>Keep the day moving. See what needs attention and where the team is headed.</p>
              </div>
              {['superuser', 'admin'].includes(currentUser.role) && (
                <button className="btn btn-primary" onClick={() => setActiveTab('tasks')}>View all jobs <span aria-hidden="true">Ã¢â€ â€”</span></button>
              )}
            </header>
            <div className="grid-cols-4">
              {[
                { label: 'Open Jobs',          value: kpis.openTasks,                              color: 'var(--text-main)', icon: 'Ã°Å¸â€œâ€¹' },
                { label: 'Overdue Tasks',       value: kpis.overdueTasks,                           color: '#DC2626',          icon: 'Ã¢Å¡Â Ã¯Â¸Â' },
                { label: "Today's Completions", value: kpis.todayCompletions,                       color: '#059669',          icon: 'Ã¢Å“â€¦' },
                { label: 'Month Revenue',       value: `$${Number(kpis.monthlyRevenue).toFixed(2)}`,color: 'var(--text-main)', icon: 'Ã°Å¸â€™Â°' },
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
                    <h2>TodayÃ¢â‚¬â„¢s jobs</h2>
                  </div>
                  <div className="route-controls">
                    <span className="route-counter">{todayAssignments.length ? `${(assignmentSlide % todayAssignments.length) + 1} / ${todayAssignments.length}` : '0 jobs'}</span>
                    {todayAssignments.length > 1 && (
                      <>
                        <button className="route-control" type="button" aria-label="Previous job" onClick={() => setAssignmentSlide((current) => (current - 1 + todayAssignments.length) % todayAssignments.length)}>Ã¢â‚¬Â¹</button>
                        <button className="route-control" type="button" aria-label={assignmentPaused ? 'Resume slideshow' : 'Pause slideshow'} onClick={() => setAssignmentPaused((paused) => !paused)}>{assignmentPaused ? 'Ã¢â€“Â¶' : 'Ã¢â€¦Â¡'}</button>
                        <button className="route-control" type="button" aria-label="Next job" onClick={() => setAssignmentSlide((current) => (current + 1) % todayAssignments.length)}>Ã¢â‚¬Âº</button>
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
                        <span className="route-detail-mark" aria-hidden="true">Ã¢Å’â€“</span>
                        <div><small>WHERE</small><strong>{currentAssignment.location || 'Location not set'}</strong></div>
                      </div>
                      <div className="route-detail">
                        <span className="route-detail-mark" aria-hidden="true">Ã¢â€”Â·</span>
                        <div><small>WHEN</small><strong>{currentAssignment.scheduled_start || currentAssignment.scheduled_end ? `${currentAssignment.scheduled_start || 'Flexible'}${currentAssignment.scheduled_end ? ` Ã¢â‚¬â€œ ${currentAssignment.scheduled_end}` : ''}` : 'Time not set'}</strong></div>
                      </div>
                      <div className="route-detail">
                        <span className="route-detail-mark" aria-hidden="true">Ã¢â€”Å½</span>
                        <div><small>ASSIGNED TO</small><strong>{currentAssignment.assignee_name}</strong></div>
                      </div>
                      <div className="route-pay">
                        <small>JOB PAY</small>
                        <strong>{currentAssignment.fee === null ? 'Not available' : `$${Number(currentAssignment.fee).toFixed(2)}`}</strong>
                      </div>
                    </div>
                    <div className="route-slide-footer">
                      <span>Job #{currentAssignment.id}</span>
                      <button className="btn btn-sm" type="button" onClick={() => openDashboardTask(currentAssignment.id)}>Open job <span aria-hidden="true">Ã¢â€ â€”</span></button>
                    </div>
                  </article>
                ) : (
                  <div className="route-empty"><span aria-hidden="true">Ã¢â‚¬â€</span><strong>No assigned jobs today</strong><p>New assignments will appear here as they are scheduled.</p></div>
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
                      const daysLate = Math.max(1, Math.floor((Date.parse(`${DEFAULT_TASK_DATE}T00:00:00Z`) - Date.parse(`${task.date}T00:00:00Z`)) / 86_400_000))
                      return (
                        <button className="dashboard-job-row overdue-job-row" key={task.id} type="button" onClick={() => openDashboardTask(task.id)}>
                          <span className="job-row-date">{daysLate}d</span>
                          <span className="job-row-copy"><strong>{task.customer}</strong><small>{task.location || 'Location not set'}</small></span>
                          <span className="job-row-arrow" aria-hidden="true">Ã¢â€ â€”</span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="dashboard-clear-state"><span aria-hidden="true">Ã¢Å“â€œ</span><strong>Nothing overdue</strong><small>Your open jobs are on schedule.</small></div>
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
                    <button className="dashboard-text-link" type="button" onClick={() => { setTaskPage('active'); setActiveTab('tasks') }}>All jobs <span aria-hidden="true">Ã¢â€ â€”</span></button>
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
                  <div className="dashboard-clear-state"><span aria-hidden="true">Ã¢Å“â€œ</span><strong>All caught up</strong><small>No open jobs right now.</small></div>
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

        {activeTab === 'tasks' && !selectedTask && (
          <section className="tasks-view">
            <header className="tasks-heading">
              <div><p className="page-eyebrow">FIELD OPERATIONS</p><h1>Tasks</h1><p>{new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${taskToday}T12:00:00`))}</p></div>
            </header>

            <div className="task-summary-grid" aria-label="Task summary">
              {taskSummaryCards.map((card) => (
                <button key={card.id} type="button" className={`task-summary-card tone-${card.tone} ${taskSummaryFilter === card.id ? 'selected' : ''}`} aria-pressed={taskSummaryFilter === card.id} onClick={() => { setTaskPage('active'); setTaskQuickFilter('all'); setTaskSummaryFilter(taskSummaryFilter === card.id ? null : card.id) }}>
                  <span>{card.label}</span><strong>{card.value}</strong>
                </button>
              ))}
            </div>

            <div className="task-controls">
              <div className="segmented-control task-status-controls" role="group" aria-label="Task status view">
                {[['active', 'Active'], ['finished', 'Finished'], ['cancelled', 'Cancelled']].map(([value, label]) => <button key={value} type="button" aria-pressed={taskPage === value} className={taskPage === value ? 'selected' : ''} onClick={() => { setTaskPage(value); setTaskSummaryFilter(null); setSelectedRowId(null) }}>{label}</button>)}
              </div>
              <div className="segmented-control quick-filters" role="group" aria-label="Quick filters">
                {[['all', 'All'], ['today', 'Today'], ['unassigned', 'Unassigned'], ['urgent', 'Urgent']].map(([value, label]) => <button key={value} type="button" aria-pressed={taskQuickFilter === value} className={taskQuickFilter === value ? 'selected' : ''} onClick={() => { setTaskQuickFilter(value); setTaskSummaryFilter(null) }}>{label}</button>)}
              </div>
              <div className="mobile-task-chips" role="group" aria-label="Task filters">
                {[['active', 'Active'], ['finished', 'Finished'], ['cancelled', 'Cancelled'], ['all', 'All'], ['today', 'Today'], ['unassigned', 'Unassigned'], ['urgent', 'Urgent']].map(([value, label]) => {
                  const selected = ['active', 'finished', 'cancelled'].includes(value) ? taskPage === value : value === 'all' ? taskQuickFilter === 'all' : taskQuickFilter === value
                  const onClick = () => {
                    if (['active', 'finished', 'cancelled'].includes(value)) {
                      setTaskPage(value)
                      setTaskSummaryFilter(null)
                      setSelectedRowId(null)
                    } else {
                      setTaskQuickFilter(value)
                      setTaskSummaryFilter(null)
                    }
                  }
                  return <button key={value} type="button" aria-pressed={selected} className={selected ? 'selected' : ''} onClick={onClick}>{label}</button>
                })}
              </div>
            </div>

            <div className={`task-page-layout ${selectedRow ? 'has-detail' : ''}`}>
              <div className="task-list-column">
                {dataLoading && tasks.length === 0 ? (
                  <div className="task-skeleton-list" role="status" aria-label="Loading tasks">{Array.from({ length: 5 }, (_, index) => <div className="task-skeleton-row" key={index}><i /><i /><i /><i /></div>)}</div>
                ) : dataError ? (
                  <div className="task-inline-error" role="alert"><span>{dataError}</span><button type="button" className="btn btn-primary" onClick={refreshData}>Retry</button></div>
                ) : taskRows.length === 0 ? (
                  <div className="task-empty-state"><span className="empty-mark" aria-hidden="true"><Icon name="tasks" size={22} /></span><h2>{tasks.length ? 'No tasks match these filters' : 'Nothing on the board yet'}</h2><p>{tasks.length ? 'Try another view or clear the quick filters.' : 'Create a task to get the next visit on the schedule.'}</p><button type="button" className="btn btn-primary" onClick={() => setShowNewTaskModal(true)}>Create your first task</button></div>
                ) : (
                  <>
                    <div className="task-table-wrap">
                      <table className="task-table">
                        <thead><tr><th>Time</th><th>Status</th><th>Customer &amp; location</th><th>Assigned</th><th className="fee-heading">Fee</th></tr></thead>
                        <tbody onKeyDown={(event) => {
                          if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
                          event.preventDefault()
                          const rows = [...event.currentTarget.querySelectorAll('[data-task-id]')]
                          const currentIndex = rows.indexOf(document.activeElement)
                          rows[Math.max(0, Math.min(rows.length - 1, currentIndex + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus()
                        }}>
                          {taskRows.map((task) => {
                            const overdue = task.status !== 'Finished' && task.status !== 'Cancelled' && task.date < taskToday
                            const statusLabel = task.status === 'Finished' ? 'Finished' : task.status === 'Cancelled' ? 'Cancelled' : overdue ? 'Overdue' : task.status === 'In Action' ? 'In progress' : !task.assigned_to && !task.assignee ? 'Needs technician' : 'Scheduled'
                            const statusTone = statusLabel === 'Overdue' ? 'overdue' : statusLabel === 'In progress' ? 'progress' : statusLabel === 'Needs technician' ? 'technician' : statusLabel === 'Cancelled' ? 'cancelled' : 'done'
                            const time = task.scheduled_start || task.scheduled_end ? `${task.scheduled_start || 'Flexible'}${task.scheduled_end ? ` Ã¢â‚¬â€œ ${task.scheduled_end}` : ''}` : 'Time not set'
                            return <tr key={task.id} data-task-id={task.id} tabIndex={0} aria-selected={selectedRowId === task.id} className={`${selectedRowId === task.id ? 'is-selected' : ''} ${task.priority === 'Urgent' ? 'is-urgent' : task.priority === 'High' ? 'is-high-priority' : ''}`} onClick={() => selectTaskRow(task)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectTaskRow(task) } }}>
                              <td><strong>{new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(`${task.date}T12:00:00`))}</strong><small>{time}</small></td>
                              <td><span className={`task-status status-${statusTone}`}><i />{task.priority === 'Urgent' && statusLabel !== 'Overdue' ? `Urgent Ã‚Â· ${statusLabel}` : statusLabel}</span></td>
                              <td className="customer-cell"><strong>{task.customer}</strong><small>{task.location || 'Address not provided'}</small></td>
                              <td>{task.assignee?.name || task.assignee_name || 'Unassigned'}</td>
                              <td className="fee-cell">{currentUser.role === 'worker' && !currentUser.can_view_billing ? 'Not available' : `$${Number(task.fee || 0).toFixed(2)}`}</td>
                            </tr>
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="keyboard-table-hint" aria-hidden="true">↑/↓ select · Enter open</p>
                    <div className="task-mobile-list">
                    {taskRows.map((task) => {
                        const overdue = task.status !== 'Finished' && task.status !== 'Cancelled' && task.date < taskToday
                        const statusLabel = task.status === 'Finished' ? 'Finished' : task.status === 'Cancelled' ? 'Cancelled' : overdue ? 'Overdue' : task.status === 'In Action' ? 'In progress' : !task.assigned_to && !task.assignee ? 'Needs technician' : 'Scheduled'
                        const statusTone = statusLabel === 'Overdue' ? 'overdue' : statusLabel === 'In progress' ? 'progress' : statusLabel === 'Needs technician' ? 'technician' : statusLabel === 'Cancelled' ? 'cancelled' : 'done'
                        return <button type="button" key={task.id} className={`task-mobile-card ${selectedRowId === task.id ? 'is-selected' : ''} ${task.priority === 'Urgent' ? 'is-urgent' : ''}`} onClick={() => selectTaskRow(task)}>
                          <span className="mobile-task-top"><span>{new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(`${task.date}T12:00:00`))} Ã‚Â· {task.scheduled_start || 'Time not set'}</span><span className={`task-status status-${statusTone}`}><i />{task.priority === 'Urgent' && statusLabel !== 'Overdue' ? `Urgent Ã‚Â· ${statusLabel}` : statusLabel}</span></span>
                          <strong>{task.customer}</strong><small>{task.location || 'Address not provided'}</small>
                          <span className="mobile-task-bottom"><span>{task.assignee?.name || task.assignee_name || 'Unassigned'}</span><strong>{currentUser.role === 'worker' && !currentUser.can_view_billing ? 'Not available' : `$${Number(task.fee || 0).toFixed(2)}`}</strong></span>
                        </button>
                      })}
                    </div>
                  </>
                )}
              </div>

              {selectedRow && <>
                <button type="button" className="detail-sheet-backdrop" aria-label="Close task details" onClick={() => setSelectedRowId(null)} />
                <aside className="task-detail-panel" aria-labelledby="task-detail-title">
                  <header className="detail-panel-header"><span className={`task-status status-${selectedRow.status === 'Finished' ? 'done' : selectedRow.status === 'Cancelled' ? 'cancelled' : selectedRow.date < taskToday ? 'overdue' : selectedRow.status === 'In Action' ? 'progress' : selectedRow.assigned_to || selectedRow.assignee ? 'done' : 'technician'}`}><i />{selectedRow.status === 'Finished' ? 'Finished' : selectedRow.status === 'Cancelled' ? 'Cancelled' : selectedRow.date < taskToday ? 'Overdue' : selectedRow.status === 'In Action' ? 'In progress' : selectedRow.assigned_to || selectedRow.assignee ? 'Scheduled' : 'Needs technician'}</span><button type="button" className="icon-button" aria-label="Close task details" onClick={() => setSelectedRowId(null)}><Icon name="close" /></button></header>
                  <h2 id="task-detail-title">{selectedRow.customer}</h2>
                  <p className="detail-address"><Icon name="location" size={16} />{selectedRow.location || 'Address not provided'}</p>
                  <p className="detail-time"><Icon name="clock" size={16} />{new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${selectedRow.date}T12:00:00`))} Ã‚Â· {selectedRow.scheduled_start || 'Time not set'}{selectedRow.scheduled_end ? ` Ã¢â‚¬â€œ ${selectedRow.scheduled_end}` : ''}</p>
                  <ol className="task-progress-list" aria-label="Task progress">
                    {['Created', 'Waiting for technician', 'On the way', 'Finished and paid'].map((step, index) => {
                      const completedIndex = selectedRow.status === 'Finished' ? 3 : selectedRow.status === 'In Action' ? 2 : selectedRow.assigned_to || selectedRow.assignee ? 1 : 0
                      return <li key={step} className={index <= completedIndex ? 'complete' : ''}><span className="progress-step-mark">{index <= completedIndex ? 'Ã¢Å“â€œ' : ''}</span><span>{step}</span></li>
                    })}
                  </ol>
                  {taskActionError && <p className="task-action-error" role="alert">{taskActionError}</p>}
                  {['admin', 'superuser'].includes(currentUser.role) && selectedRow.status !== 'Finished' && selectedRow.status !== 'Cancelled' && <form className="assign-form" onSubmit={async (event) => { event.preventDefault(); if (!assignmentValue) return; if (await updateTaskFields(selectedRow.id, { assigned_to: Number(assignmentValue) })) setSelectedRowId(selectedRow.id) }}><label htmlFor="assign-technician">Assign technician</label><select id="assign-technician" value={assignmentValue} onChange={(event) => setAssignmentValue(event.target.value)}><option value="">Choose a technician</option>
                          {users.filter((user) => user.role === 'worker' && user.active).map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
                        </select><button type="submit" className="btn btn-primary">Assign technician</button></form>}
                  <div className="detail-action-row">
                    {selectedRow.status !== 'Finished' && selectedRow.status !== 'Cancelled' && (
                      <button
                        type="button"
                        className="detail-primaryaction"
                        onClick={() => updateTaskFields(selectedRow.id, { status: selectedRow.status === 'In Action' ? 'Finished' : 'In Action' })}
                      >{selectedRow.status === 'In Action' ? 'Complete task' : 'Start task'}</button>
                    )}
                    {(() => { const customer = customers.find((item) => item.id === selectedRow.customer_id || item.name === selectedRow.customer); return customer?.phone ? <a className="btn" href={`tel:${customer.phone}`}><Icon name="phone" size={16} />Call</a> : <button type="button" className="btn" disabled title="No phone number is on file"><Icon name="phone" size={16} />Call</button> })()}
                    <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedRow.location || '')}`} target="_blank" rel="noreferrer"><Icon name="location" size={16} />Directions</a>
                    {selectedRow.status !== 'Finished' && selectedRow.status !== 'Cancelled' && <button type="button" className="btn btn-danger" onClick={() => updateTaskFields(selectedRow.id, { status: 'Cancelled' })}>Cancel task</button>}
                  </div>
                  <button type="button" className="full-work-order-link" onClick={() => { setSelectedRowId(null); openTaskDetail(selectedRow.id) }}>Open full work order <Icon name="arrow" size={16} /></button>
                </aside>
              </>}
            </div>
          </section>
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
            currentUser={ currentUser}
            settings={settings}
            auditLogs={auditLogs}
            onRefresh={refreshData}
            companySerial={generatedCompanySerial}
            onCompanySerialChange={setGeneratedCompanySerial}
            theme={theme}
            onThemeChange={setTheme}
          />
        )}

        {activeTab === 'report' && <ReportView currentUser={currentUser} />}

        {activeTab === 'help' && <HelpView />}
        {activeTab === 'database' && currentUser.role === 'superuser' && (
          <Suspense fallback={<ViewFallback />}>
            <LazyDatabaseInspector />
          </Suspense>
        )}
      </main>

      </div>

      <nav className="mobile-navigation" aria-label="Mobile navigation">
        {navigation.filter((item) => ['dashboard', 'tasks', 'inventory', 'team'].includes(item.id)).map((item) => <button key={item.id} type="button" className={activeTab === item.id ? 'active' : ''} aria-current={activeTab === item.id ? 'page' : undefined} onClick={() => { setActiveTab(item.id); setSelectedTask(null); setSelectedRowId(null); setMobileMoreOpen(false) }}><Icon name={item.icon} size={18} /><span>{item.label}</span></button>)}
        <button type="button" className={mobileMoreOpen ? 'active' : ''} aria-expanded={mobileMoreOpen} aria-haspopup="dialog" onClick={() => setMobileMoreOpen((open) => !open)}><Icon name="settings" size={18} /><span>More</span></button>
      </nav>

      {mobileMoreOpen && (
        <>
          <button type="button" className="mobile-more-backdrop" aria-label="Close More menu" onClick={() => setMobileMoreOpen(false)} />
          <aside className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="More options">
            <header><strong>More</strong><button type="button" className="icon-button" aria-label="Close More menu" onClick={() => setMobileMoreOpen(false)}><Icon name="close" /></button></header>
            <button type="button" onClick={() => { setMobileMoreOpen(false); setActiveTab('report'); setSelectedTask(null) }}><Icon name="reports" /><span>Reports</span></button>
            <button type="button" onClick={() => { setMobileMoreOpen(false); setActiveTab('settings'); setSelectedTask(null) }}><Icon name="settings" /><span>Settings</span></button>
            <button type="button" onClick={() => { setMobileMoreOpen(false); setActiveTab('help'); setSelectedTask(null) }}><Icon name="help" /><span>Help &amp; workflows</span></button>
            {currentUser.role === 'superuser' && (

              <button type="button" onClick={() => { setMobileMoreOpen(false); setActiveTab('database'); setSelectedTask(null) }}>
                <Icon name="database" /><span>Database</span>
              </button>
            )}
           

            <div className="mobile-theme-row"><span>Theme</span><div className="segmented-control compact-theme-control" role="group" aria-label="Theme">
              {[['dark', 'Dark'], ['light', 'Light'], ['high-contrast', 'High contrast']].map(([value, label]) => <button key={value} type="button" aria-pressed={theme === value} className={theme === value ? 'selected' : ''} onClick={() => setTheme(value)}>{label}</button>)}
            </div></div>
            <button type="button" className="mobile-more-signout" onClick={handleLogout}>Sign out</button>
          </aside>
        </>
      )}

      {showNewTaskModal && <NewTaskModal users={users} onClose={() => setShowNewTaskModal(false)} onCreated={() => { setShowNewTaskModal(false); refreshData(); }} />}
      {showNewCustomerModal && <NewCustomerModal onClose={() => setShowNewCustomerModal(false)} onCreated={() => { setShowNewCustomerModal(false); refreshData(); }} />}
      {showNewInventoryModal && <NewInventoryModal onClose={() => setShowNewInventoryModal(false)} onCreated={() => { setShowNewInventoryModal(false); refreshData(); }} />}
      {showNewQuoteModal && <NewQuoteModal customers={customers} onClose={() => setShowNewQuoteModal(false)} onCreated={() => { setShowNewQuoteModal(false); refreshData(); }} />}
      {showNewUserModal && <NewUserModal currentUser={currentUser} onClose={() => setShowNewUserModal(false)} onCreated={() => { setShowNewUserModal(false); refreshData(); }} />}
    </div>
  )
}
