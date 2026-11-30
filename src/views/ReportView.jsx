import { useCallback, useEffect, useState } from 'react'

export default function ReportView({ currentUser }) {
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
    <div className="stack-lg">
      <div>
        <h2>Report or Recommend</h2>
        <p className="muted">Report a bug or share an idea for improving TaskIT. Please avoid including passwords or other sensitive information.</p>
      </div>
      <form className="card stack-md" onSubmit={submitReport}>
        <h3>Send feedback</h3>
        {error && <p role="alert" className="form-error">{error}</p>}
        {notice && <p role="status" className="form-success">{notice}</p>}
        <div>
          <label htmlFor="report-type">Type</label>
          <select id="report-type" value={type} onChange={(event) => setType(event.target.value)}>
            <option value="bug">Report a bug or problem</option>
            <option value="suggestion">Recommend a change</option>
          </select>
        </div>
        <div>
          <label htmlFor="report-subject">Subject</label>
          <input id="report-subject" maxLength="120" required value={subject} onChange={(event) => setSubject(event.target.value)} />
        </div>
        <div>
          <label htmlFor="report-description">Details</label>
          <textarea id="report-description" rows="5" maxLength="3000" required value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What happened, what did you expect, and how can we reproduce it?" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit report'}</button>
      </form>

      <div className="card">
        <h3>{currentUser.role === 'superuser' ? 'Feedback from all companies' : currentUser.role === 'admin' ? 'Company feedback' : 'Your reports'}</h3>
        <div className="table-container mt-sm">
          <table>
            <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.id}>
                  <td>{report.created_at}</td>
                  <td>{report.actor_name || 'System'}</td>
                  <td><code>{report.action}</code></td>
                  <td>{report.target_type} #{report.target_id || '-'}</td>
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
