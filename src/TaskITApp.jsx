import { useEffect, useMemo, useState } from 'react'
import './App.css'

const addDays = (offset) => {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  return date.toLocaleDateString('en-CA')
}

const toIsoDate = (date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const formatMoney = (value) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
}).format(value)

const formatDate = (value, options = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  new Date(`${value}T12:00:00`).toLocaleDateString('en-US', options)

const formatDayName = (value) => formatDate(value, { weekday: 'long' })
const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })

  if (response.status === 204) return null
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.')
  return result
}

function App() {
  const [user, setUser] = useState(null)
  const [companyName, setCompanyName] = useState('Company Name')
  const [needsSetup, setNeedsSetup] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState('')
  const [tasks, setTasks] = useState([])
  const [accounts, setAccounts] = useState([])
  const [setupForm, setSetupForm] = useState({ companyName: '', name: '', email: '', password: '' })
  const [loginForm, setLoginForm] = useState({ username: '', password: '' })
  const [loginBusy, setLoginBusy] = useState(false)
  const [taskForm, setTaskForm] = useState({ date: addDays(0), customer: '', location: '', fee: '' })
  const [accountForm, setAccountForm] = useState({ name: '', email: '', password: '' })
  const [accountError, setAccountError] = useState('')
  const [accountNotice, setAccountNotice] = useState('')
  const [taskError, setTaskError] = useState('')
  const [calendarExpanded, setCalendarExpanded] = useState(false)
  const [selectedDay, setSelectedDay] = useState(addDays(0))
  const [pendingDeleteId, setPendingDeleteId] = useState(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [paymentReviewId, setPaymentReviewId] = useState(null)
  const [paymentConfirmation, setPaymentConfirmation] = useState('')

  const role = user?.role
  const canManageTeam = role === 'superuser' || role === 'admin'
  const canSchedule = role === 'superuser' || role === 'admin'
  const accountRole = role === 'superuser' ? 'admin' : role === 'admin' ? 'worker' : ''
  const today = addDays(0)

  const loadWorkspace = async () => {
    const status = await api('/api/auth/status')
    setUser(status.user)
    setCompanyName(status.companyName)
    setNeedsSetup(status.needsSetup)
    if (!status.user) {
      setTasks([])
      setAccounts([])
      return
    }

    const requests = [api('/api/tasks')]
    if (status.user.role === 'superuser' || status.user.role === 'admin') {
      requests.push(api('/api/users'))
    }
    const [savedTasks, savedAccounts = []] = await Promise.all(requests)
    setTasks(savedTasks)
    setAccounts(savedAccounts)
  }

  useEffect(() => {
    let active = true
    api('/api/auth/status')
      .then(async (status) => {
        if (!active) return
        setUser(status.user)
        setCompanyName(status.companyName)
        setNeedsSetup(status.needsSetup)
        if (status.user) {
          const requests = [api('/api/tasks')]
          if (status.user.role === 'superuser' || status.user.role === 'admin') {
            requests.push(api('/api/users'))
          }
          const [savedTasks, savedAccounts = []] = await Promise.all(requests)
          if (active) {
            setTasks(savedTasks)
            setAccounts(savedAccounts)
          }
        }
      })
      .catch((error) => {
        if (active) setPageError(error.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const liveTasks = tasks.filter((task) => task.status === 'live')
  const historyTasks = tasks.filter((task) => task.status === 'done')
  const pendingDeleteTasks = tasks.filter((task) => task.pendingDelete)
  const openReceivables = tasks.filter((task) => task.status === 'done' && task.paymentState !== 'paid')
  const todayTasks = liveTasks.filter((task) => task.date === today)
  const todayRevenue = todayTasks.reduce((sum, task) => sum + task.fee, 0)
  const totalReceivables = openReceivables.reduce((sum, task) => sum + task.fee, 0)
  const monthTitle = new Date(`${selectedDay}T12:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })

  const calendarMatrix = useMemo(() => {
    const selected = new Date(`${selectedDay}T12:00:00`)
    const monthStart = new Date(selected.getFullYear(), selected.getMonth(), 1)
    const startOffset = (monthStart.getDay() + 6) % 7
    const firstCell = new Date(monthStart)
    firstCell.setDate(monthStart.getDate() - startOffset)
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(firstCell)
      date.setDate(firstCell.getDate() + index)
      return date
    })
  }, [selectedDay])

  const timelineTasks = [...tasks].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8)

  const handleLogin = async (event) => {
    event.preventDefault()
    setLoginBusy(true)
    setPageError('')
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm),
      })
      await loadWorkspace()
      setLoginForm({ username: '', password: '' })
    } catch (error) {
      setPageError(error.message)
    } finally {
      setLoginBusy(false)
    }
  }

  const handleSetup = async (event) => {
    event.preventDefault()
    setLoginBusy(true)
    setPageError('')
    try {
      await api('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(setupForm),
      })
      await loadWorkspace()
      setSetupForm({ companyName: '', name: '', email: '', password: '' })
    } catch (error) {
      setPageError(error.message)
    } finally {
      setLoginBusy(false)
    }
  }

  const handleLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' })
      setUser(null)
      setTasks([])
      setAccounts([])
    } catch (error) {
      setPageError(error.message)
    }
  }

  const createAccount = async (event) => {
    event.preventDefault()
    setAccountError('')
    setAccountNotice('')
    try {
      const account = await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({ ...accountForm, role: accountRole }),
      })
      setAccounts((current) => [account, ...current])
      setAccountForm({ name: '', email: '', password: '' })
      setAccountNotice(`${account.role === 'admin' ? 'Admin' : 'Worker'} account created for ${account.name}.`)
    } catch (error) {
      setAccountError(error.message)
    }
  }

  const createTask = async (event, keepFlow = false) => {
    event.preventDefault()
    setTaskError('')
    try {
      await api('/api/tasks', {
        method: 'POST',
        body: JSON.stringify(taskForm),
      })
      await loadWorkspace()
      setSelectedDay(taskForm.date)
      setTaskForm((current) => ({
        date: keepFlow ? current.date : addDays(0),
        customer: '',
        location: '',
        fee: '',
      }))
    } catch (error) {
      setTaskError(error.message)
    }
  }

  const updateTasks = async (endpoint, body = {}) => {
    setTaskError('')
    try {
      await api(endpoint, { method: 'POST', body: JSON.stringify(body) })
      await loadWorkspace()
    } catch (error) {
      setTaskError(error.message)
    }
  }

  const submitDeleteRequest = async () => {
    if (!pendingDeleteId || !deleteReason.trim()) return
    await updateTasks(`/api/tasks/${pendingDeleteId}/delete-request`, { reason: deleteReason })
    setPendingDeleteId(null)
    setDeleteReason('')
  }

  const reviewDelete = async (id, decision) => {
    await updateTasks(`/api/tasks/${id}/delete-review`, { decision })
  }

  const verifyPayment = async () => {
    if (paymentConfirmation !== 'PAID') return
    await updateTasks(`/api/tasks/${paymentReviewId}/payment/verify`, {
      confirmation: paymentConfirmation,
    })
    setPaymentReviewId(null)
    setPaymentConfirmation('')
  }

  const changeMonth = (offset) => {
    const date = new Date(`${selectedDay}T12:00:00`)
    date.setDate(1)
    date.setMonth(date.getMonth() + offset)
    setSelectedDay(toIsoDate(date))
  }

  if (loading) {
    return <main className="auth-screen"><div className="loading-mark">TASK<span>IT</span></div></main>
  }

  if (!user) {
    return (
      <main className="auth-screen">
        <div className="auth-glow" />
        <header className="auth-topbar">
          <a className="brand-lockup" href="#login"><span className="brand-mark">T</span><span>Task IT</span></a>
          <span className="auth-top-label">SERVICE OPERATIONS</span>
        </header>
        <div className="auth-layout">
          <section className="auth-intro">
            <p className="eyebrow">THE WORKDAY, CONNECTED</p>
            <h1>Good work.<br />Well <span>organized.</span></h1>
            <p className="auth-copy">Your crew, schedule, and service history in one clear place.</p>
            <div className="auth-proof"><span className="proof-line" /> Built for service teams that move</div>
          </section>
          <form id="login" className="auth-card" onSubmit={needsSetup ? handleSetup : handleLogin}>
            <p className="eyebrow">{needsSetup ? 'FIRST-TIME SETUP' : 'WORKSPACE ACCESS'}</p>
            <h2>{needsSetup ? 'Create your workspace' : 'Welcome back'}</h2>
            <p className="auth-card-copy">{needsSetup ? 'Set up the company owner account to get started.' : 'Sign in to your company workspace.'}</p>
            {pageError && <p className="form-error" role="alert">{pageError}</p>}
            {needsSetup && <label className="auth-field"><span>Company name</span><input type="text" autoComplete="organization" value={setupForm.companyName} onChange={(event) => setSetupForm((current) => ({ ...current, companyName: event.target.value }))} minLength="2" maxLength="160" required /></label>}
            {needsSetup && <label className="auth-field"><span>Your name</span><input type="text" autoComplete="name" value={setupForm.name} onChange={(event) => setSetupForm((current) => ({ ...current, name: event.target.value }))} minLength="2" maxLength="120" required /></label>}
            <label className="auth-field">
              <span>Username</span>
              <input
                type="text"
                autoComplete="username"
                value={needsSetup ? setupForm.email : loginForm.username}
                onChange={(event) => needsSetup
                  ? setSetupForm((current) => ({ ...current, email: event.target.value }))
                  : setLoginForm((current) => ({ ...current, username: event.target.value }))}
                placeholder="your username"
                required
              />
            </label>
            <label className="auth-field">
              <span>Password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={needsSetup ? setupForm.password : loginForm.password}
                onChange={(event) => needsSetup
                  ? setSetupForm((current) => ({ ...current, password: event.target.value }))
                  : setLoginForm((current) => ({ ...current, password: event.target.value }))}
                placeholder={needsSetup ? 'At least 12 characters' : 'Enter your password'}
                minLength={needsSetup ? 12 : undefined}
                required
              />
            </label>
            <button type="submit" className="primary auth-submit" disabled={loginBusy}>
              {loginBusy ? 'Please wait…' : needsSetup ? 'Create owner account' : 'Login'}
            </button>
            <p className="auth-footnote">{needsSetup ? 'This one-time setup creates the workspace superuser.' : 'Accounts are created by your workspace administrator.'}</p>
          </form>
        </div>
        <footer className="auth-footer"><span>Task IT</span><span>Built for the people who get it done.</span></footer>
      </main>
    )
  }

  return (
    <div className="app-shell workspace-shell">
      <header className="workspace-topbar">
        <a className="brand-lockup" href="#overview" aria-label="TaskIT overview">
          <span className="brand-mark">T</span><span>Task IT</span>
        </a>
        <nav className="workspace-nav" aria-label="Workspace navigation">
          <a href="#overview">Overview</a>
          <a href="#calendar">Calendar</a>
          {canSchedule && <a href="#add-task">Add task</a>}
          <a href="#history">History</a>
          <a href="#cash_receivables">Receivables</a>
          {canManageTeam && <a href="#team">Team</a>}
        </nav>
        <div className="workspace-user">
          <div className="user-avatar">{user.name.slice(0, 1).toUpperCase()}</div>
          <div className="user-copy"><strong>{user.name}</strong><span>{user.role}</span></div>
          <button type="button" className="logout-button" onClick={handleLogout}>Log out</button>
        </div>
      </header>

      {pageError && <div className="workspace-alert" role="alert">{pageError}<button onClick={() => setPageError('')} aria-label="Dismiss alert">×</button></div>}

      <main>
        <section id="overview" className="workspace-heading">
          <div>
            <p className="eyebrow">{formatDate(today, { weekday: 'long', month: 'long', day: 'numeric' })} <span className="heading-separator">/</span> OPERATIONS OVERVIEW</p>
            <h1>{companyName}</h1>
            <p className="heading-subtitle">Your service day, in one clear view.</p>
          </div>
          <a href={canSchedule ? '#add-task' : '#calendar'} className="primary heading-action">{canSchedule ? '+ Add a task' : 'View schedule'}</a>
        </section>

        <section className="metric-grid" aria-label="Business overview">
          <article className="metric-card metric-primary">
            <div className="metric-top"><span>ACTIVE JOBS</span><span className="metric-icon">↗</span></div>
            <strong>{liveTasks.length}</strong>
            <small>Across your schedule</small>
            <div className="metric-spark"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
          </article>
          <article className="metric-card">
            <div className="metric-top"><span>TODAY'S JOBS</span><span className="metric-icon">◷</span></div>
            <strong>{todayTasks.length}</strong>
            <small>{formatMoney(todayRevenue)} scheduled today</small>
            <div className="metric-trend"><span className="trend-dot" />Live schedule</div>
          </article>
          <article className="metric-card">
            <div className="metric-top"><span>TO COLLECT</span><span className="metric-icon">$</span></div>
            <strong>{formatMoney(totalReceivables)}</strong>
            <small>{openReceivables.length} outstanding invoices</small>
            <div className="metric-trend">{openReceivables.filter((task) => task.paymentState === 'pending_admin').length} awaiting verification</div>
          </article>
        </section>

        <section className="overview-grid">
          <article id="note" className="content-panel note-panel">
            <div className="section-heading">
              <div><p className="eyebrow">YOUR DAILY BRIEF</p><h2>Note</h2></div>
              <span className="date-stamp">{formatDate(today, { month: 'short', day: 'numeric' })}</span>
            </div>
            <p className="note-day">{formatDayName(today)}, {formatDate(today, { month: 'long', day: 'numeric', year: 'numeric' })}</p>
            {todayTasks.length ? (
              <div className="current-work">
                <span className="tiny-label">NEXT CUSTOMER</span>
                <strong>{todayTasks[0].customer}</strong>
                <span>{todayTasks[0].location}</span>
                <div className="current-work-footer"><span>{todayTasks.length} appointments today</span><span>{formatMoney(todayTasks[0].fee)}</span></div>
              </div>
            ) : (
              <div className="no-work-state"><span className="no-work-mark">—</span><div><strong>No current work</strong><p>Nothing scheduled for today. Your crew is clear.</p></div></div>
            )}
            {todayTasks.length > 1 && (
              <div className="next-customers">
                {todayTasks.slice(1).map((task) => <div key={task.id}><span>{task.customer}</span><span>{formatMoney(task.fee)}</span></div>)}
              </div>
            )}
          </article>

          <article className="content-panel schedule-preview">
            <div className="section-heading">
              <div><p className="eyebrow">UP NEXT</p><h2>Live schedule</h2></div>
              <a href="#calendar" className="text-link">Open calendar <span>↗</span></a>
            </div>
            {liveTasks.length ? (
              <div className="compact-task-list">
                {[...liveTasks].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4).map((task) => (
                  <div className="compact-task" key={task.id}>
                    <div className="task-date-block"><strong>{formatDate(task.date, { day: '2-digit' })}</strong><span>{formatDate(task.date, { month: 'short' })}</span></div>
                    <div className="compact-task-copy"><strong>{task.customer}</strong><span>{task.location}</span></div>
                    <span className="compact-fee">{formatMoney(task.fee)}</span>
                  </div>
                ))}
              </div>
            ) : <div className="empty-inline">No jobs on the schedule yet.</div>}
          </article>
        </section>

        <section id="calendar" className={`content-panel calendar-panel ${calendarExpanded ? 'expanded' : ''}`}>
          <div className="section-heading calendar-heading">
            <div><p className="eyebrow">PLAN AHEAD</p><h2>Calendar</h2></div>
            <div className="calendar-tools">
              <div className="month-switcher">
                <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month">‹</button>
                <strong>{monthTitle}</strong>
                <button type="button" onClick={() => changeMonth(1)} aria-label="Next month">›</button>
              </div>
              <button type="button" className="quiet-button" onClick={() => setCalendarExpanded((value) => !value)}>
                {calendarExpanded ? 'Close focus' : 'Expand calendar'}
              </button>
            </div>
          </div>
          <div className="calendar-grid">
            {weekDays.map((day) => <div key={day} className="weekday-label">{day}</div>)}
            {calendarMatrix.map((date) => {
              const isoDate = toIsoDate(date)
              const count = tasks.filter((task) => task.date === isoDate).length
              const inMonth = date.getMonth() === new Date(`${selectedDay}T12:00:00`).getMonth()
              return (
                <button
                  key={isoDate}
                  type="button"
                  className={`calendar-day ${inMonth ? '' : 'muted'} ${isoDate === selectedDay ? 'selected' : ''} ${isoDate === today ? 'today' : ''}`}
                  onClick={() => setSelectedDay(isoDate)}
                >
                  <span>{date.getDate()}</span>{count > 0 && <em>{count}</em>}
                </button>
              )
            })}
          </div>
          {calendarExpanded && (
            <div className="timeline-panel">
              <div className="section-heading"><div><p className="eyebrow">ALL DATES</p><h2>Task timeline</h2></div></div>
              {timelineTasks.length ? timelineTasks.map((task) => (
                <div className="timeline-row" key={task.id}><span className="timeline-dot" /><span>{formatDate(task.date)}</span><strong>{task.customer}</strong><small>{task.location}</small><span className="compact-fee">{formatMoney(task.fee)}</span></div>
              )) : <div className="empty-inline">Your timeline will appear as jobs are scheduled.</div>}
            </div>
          )}
        </section>

        {canSchedule && (
          <section id="add-task" className="content-panel workflow-panel">
            <div className="section-heading"><div><p className="eyebrow">BOOK A VISIT</p><h2>Add task</h2></div><span className="panel-note">Add another customer to continue the day's route.</span></div>
            <form className="task-form" onSubmit={(event) => createTask(event, false)}>
              <div className="field-grid">
                <label><span>Date</span><input type="date" value={taskForm.date} onChange={(event) => setTaskForm((current) => ({ ...current, date: event.target.value }))} required /></label>
                <label><span>Customer name</span><input value={taskForm.customer} onChange={(event) => setTaskForm((current) => ({ ...current, customer: event.target.value }))} placeholder="Customer name" maxLength="160" required /></label>
                <label><span>Location</span><input value={taskForm.location} onChange={(event) => setTaskForm((current) => ({ ...current, location: event.target.value }))} placeholder="Service address" maxLength="240" required /></label>
                <label><span>Fee</span><input type="number" min="0" step="0.01" value={taskForm.fee} onChange={(event) => setTaskForm((current) => ({ ...current, fee: event.target.value }))} placeholder="$0" required /></label>
              </div>
              {taskError && <p className="form-error" role="alert">{taskError}</p>}
              <div className="form-actions">
                <button className="primary" type="submit">Add task</button>
                <button className="secondary" type="button" onClick={(event) => createTask(event, true)}>Add next customer</button>
              </div>
            </form>
          </section>
        )}

        <section id="history" className="content-panel workflow-panel">
          <div className="section-heading"><div><p className="eyebrow">SHARED RECORD</p><h2>Schedule & history</h2></div><span className="count-label">{liveTasks.length} active / {historyTasks.length} completed</span></div>
          {taskError && <p className="form-error" role="alert">{taskError}</p>}
          {pendingDeleteTasks.length > 0 && (
            <div className="deletion-review">
              <div className="review-title"><strong>Deletion requests</strong><span>{pendingDeleteTasks.length} pending review</span></div>
              {pendingDeleteTasks.map((task) => (
                <div className="review-row" key={task.id}>
                  <div><strong>{task.customer}</strong><span>{task.deleteReason}</span></div>
                  {canManageTeam && <div className="review-actions"><button type="button" className="primary small-button" onClick={() => reviewDelete(task.id, 'approve')}>Approve</button><button type="button" className="secondary small-button" onClick={() => reviewDelete(task.id, 'reject')}>Reject</button></div>}
                </div>
              ))}
            </div>
          )}
          <div className="task-columns">
            <div className="task-list-section">
              <div className="list-heading"><h3>Live jobs</h3><span>{liveTasks.length}</span></div>
              {liveTasks.map((task) => (
                <article className="task-record" key={task.id}>
                  <div className="task-record-main"><strong>{task.customer}</strong><span>{task.location}</span><small>{formatDate(task.date)}</small></div>
                  <span className="task-record-fee">{formatMoney(task.fee)}</span>
                  <div className="record-actions">
                    <button type="button" className="quiet-button" onClick={() => updateTasks(`/api/tasks/${task.id}/finish`)}>Finished</button>
                    {role === 'worker' && !task.pendingDelete && <button type="button" className="danger-button" onClick={() => setPendingDeleteId(task.id)}>Request delete</button>}
                    {task.pendingDelete && <span className="status-pill pending">Awaiting admin</span>}
                  </div>
                </article>
              ))}
              {liveTasks.length === 0 && <div className="empty-inline">Nothing scheduled. Add a task to get started.</div>}
            </div>
            <div className="task-list-section">
              <div className="list-heading"><h3>Completed</h3><span>{historyTasks.length}</span></div>
              {historyTasks.map((task) => (
                <article className="task-record" key={task.id}>
                  <div className="task-record-main"><strong>{task.customer}</strong><span>{task.location}</span><small>{formatDate(task.date)}</small></div>
                  <span className="task-record-fee">{formatMoney(task.fee)}</span>
                  <span className={`status-pill ${task.paymentState}`}>{task.paymentState === 'paid' ? 'Paid' : task.paymentState === 'pending_admin' ? 'Pending verification' : 'Outstanding'}</span>
                </article>
              ))}
              {historyTasks.length === 0 && <div className="empty-inline">Completed jobs will be shared here.</div>}
            </div>
          </div>
        </section>

        <section id="cash_receivables" className="content-panel workflow-panel">
          <div className="section-heading"><div><p className="eyebrow">CASH CONTROL</p><h2>Receivables</h2></div><span className="count-label">{formatMoney(totalReceivables)} outstanding</span></div>
          {openReceivables.length ? openReceivables.map((task) => (
            <div className="receivable-record" key={task.id}>
              <div className="task-record-main"><strong>{task.customer}</strong><span>{task.location}</span><small>Completed {formatDate(task.date)}</small></div>
              <span className="task-record-fee">{formatMoney(task.fee)}</span>
              <span className={`status-pill ${task.paymentState}`}>{task.paymentState === 'pending_admin' ? 'Pending admin' : 'Outstanding'}</span>
              {role === 'worker' && task.paymentState === 'unpaid' && <button type="button" className="quiet-button" onClick={() => updateTasks(`/api/tasks/${task.id}/payment`)}>Mark collected</button>}
              {canManageTeam && task.paymentState === 'pending_admin' && <button type="button" className="primary small-button" onClick={() => setPaymentReviewId(task.id)}>Verify payment</button>}
            </div>
          )) : <div className="empty-inline">No outstanding completed services.</div>}
        </section>

        {canManageTeam && (
          <section id="team" className="content-panel workflow-panel">
            <div className="section-heading"><div><p className="eyebrow">ACCESS CONTROL</p><h2>Team accounts</h2></div><span className="role-callout">You can create {accountRole} accounts</span></div>
            <div className="team-grid">
              <form className="account-form" onSubmit={createAccount}>
                <h3>Create {accountRole} account</h3>
                <label><span>Full name</span><input value={accountForm.name} onChange={(event) => setAccountForm((current) => ({ ...current, name: event.target.value }))} autoComplete="name" minLength="2" maxLength="120" required /></label>
                <label><span>Work email</span><input type="email" value={accountForm.email} onChange={(event) => setAccountForm((current) => ({ ...current, email: event.target.value }))} autoComplete="email" required /></label>
                <label><span>Temporary password</span><input type="password" value={accountForm.password} onChange={(event) => setAccountForm((current) => ({ ...current, password: event.target.value }))} minLength="12" autoComplete="new-password" required /><small>Use at least 12 characters. Share it directly with the new account holder.</small></label>
                {accountError && <p className="form-error" role="alert">{accountError}</p>}
                {accountNotice && <p className="form-success" role="status">{accountNotice}</p>}
                <button className="primary" type="submit">Create {accountRole} account</button>
              </form>
              <div className="account-list">
                <div className="list-heading"><h3>Workspace accounts</h3><span>{accounts.length}</span></div>
                {accounts.map((account) => (
                  <div className="account-record" key={account.id}>
                    <div className="account-avatar">{account.name.slice(0, 1).toUpperCase()}</div>
                    <div><strong>{account.name}</strong><span>{account.email}</span></div>
                    <span className="account-role">{account.role}</span>
                  </div>
                ))}
                {accounts.length === 0 && <div className="empty-inline">Accounts you create will appear here.</div>}
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="workspace-footer"><span>Task IT</span><span>Private workspace · Access managed by your company</span></footer>

      {pendingDeleteId !== null && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-title">
          <form className="modal-card" onSubmit={(event) => { event.preventDefault(); submitDeleteRequest() }}>
            <p className="eyebrow">REVIEW REQUIRED</p><h3 id="delete-title">Request task deletion</h3>
            <p className="modal-copy">An administrator will review your reason before the job is removed.</p>
            <label><span>Reason</span><textarea value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength="1000" required /></label>
            <div className="modal-actions"><button type="submit" className="primary">Send request</button><button type="button" className="secondary" onClick={() => { setPendingDeleteId(null); setDeleteReason('') }}>Cancel</button></div>
          </form>
        </div>
      )}

      {paymentReviewId !== null && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="payment-title">
          <form className="modal-card compact" onSubmit={(event) => { event.preventDefault(); verifyPayment() }}>
            <p className="eyebrow">ADMIN VERIFICATION</p><h3 id="payment-title">Confirm payment received</h3>
            <p className="modal-copy">Type PAID exactly to clear this receivable.</p>
            <input type="text" value={paymentConfirmation} onChange={(event) => setPaymentConfirmation(event.target.value)} className={paymentConfirmation === 'PAID' ? 'valid' : ''} autoComplete="off" required />
            <div className="modal-actions"><button type="submit" className="primary" disabled={paymentConfirmation !== 'PAID'}>Confirm payment</button><button type="button" className="secondary" onClick={() => { setPaymentReviewId(null); setPaymentConfirmation('') }}>Cancel</button></div>
          </form>
        </div>
      )}
    </div>
  )
}

export default App