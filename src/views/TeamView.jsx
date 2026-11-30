import { useState } from 'react'
import { useToast } from '../components/Toast.jsx'

export default function TeamView({ users, currentUser, workerRequests, passwordRequests, onRefresh, onNewUser }) {
  const [teamError, setTeamError] = useState('')
  const [busyId, setBusyId] = useState('')
  const showToast = useToast()

  const toggleActive = async (user) => {
    try {
      const response = await fetch(`/api/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !user.active }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update account.')
      await onRefresh()
    } catch (error) {
      setTeamError(error.message)
    }
  }

  const issueTemporaryPassword = async (url) => {
    try {
      const response = await fetch(url, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not issue a temporary password.')
      showToast(`Temporary password (shown once): ${data.temporaryPassword}. Share it privately. The worker must change it at sign-in.`, 'info')
      await onRefresh()
    } catch (error) {
      setTeamError(error.message)
    }
  }

  const reviewWorkerRequest = async (id, decision) => {
    setBusyId(`worker-${id}`)
    setTeamError('')
    try {
      const response = await fetch(`/api/admin/worker-requests/${id}/${decision}`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update worker request.')
      await onRefresh()
    } catch (error) {
      setTeamError(error.message)
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <h2>User Management & Roles</h2>
        {['superuser', 'admin'].includes(currentUser.role) && (
          <button className="btn btn-primary" onClick={onNewUser}>+ Add User</button>
        )}
      </div>
      {teamError && <p role="alert" className="form-error">{teamError}</p>}
      {currentUser.role === 'admin' && (
        <>
          <div className="card">
            <h3>Worker registration requests</h3>
            {workerRequests.length === 0
              ? <p className="muted">No pending worker registrations.</p>
              : <div className="table-container"><table>
                  <thead><tr><th>Name</th><th>Email</th><th>Requested</th><th>Decision</th></tr></thead>
                  <tbody>{workerRequests.map((request) => (
                    <tr key={request.id}>
                      <td>{request.name}</td><td>{request.email}</td><td>{request.created_at}</td>
                      <td className="row">
                        <button className="btn btn-sm btn-primary" disabled={Boolean(busyId)} onClick={() => reviewWorkerRequest(request.id, 'approve')}>{busyId === `worker-${request.id}` ? 'Approving…' : 'Approve'}</button>
                        <button className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => reviewWorkerRequest(request.id, 'reject')}>Reject</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>}
          </div>
          <div className="card">
            <h3>Password recovery requests</h3>
            {passwordRequests.length === 0
              ? <p className="muted">No pending password recovery requests.</p>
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
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Skills</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td><strong>{user.name}</strong></td>
                <td>{user.email}</td>
                <td><span className="badge badge-normal">{user.role}</span></td>
                <td>{user.skills?.join(', ') || '-'}</td>
                <td>
                  <span className={`badge ${user.active ? 'badge-normal' : 'badge-urgent'}`}>
                    {user.approval_status === 'pending' ? 'Awaiting approval' : user.approval_status === 'rejected' ? 'Rejected' : user.active ? 'Active' : 'Suspended'}
                  </span>
                </td>
                <td className="row">
                  {currentUser.role === 'superuser' && (
                    <button className="btn btn-sm" onClick={() => toggleActive(user)}>{user.active ? 'Deactivate' : 'Reactivate'}</button>
                  )}
                  {user.role !== 'superuser' && user.active && user.approval_status === 'approved' && (
                    <button className="btn btn-sm" onClick={() => issueTemporaryPassword(`/api/users/${user.id}/reset-password`)}>Reset password</button>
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
