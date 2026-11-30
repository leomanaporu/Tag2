import React, { useState } from 'react'
import { useToast } from '../components/Toast.jsx'

const STATUSES = ['In Action', 'Cancelled', 'Finished']

export default function TaskDetailView({ task, currentUser: _currentUser, onBack, onRefresh }) {
  const showToast = useToast()
  const [newChecklist, setNewChecklist] = useState('')
  const activeTimer = task.time_logs?.find((log) => !log.ended_at)
  const [signerName, setSignerName] = useState('')
  const [partName, setPartName] = useState('')
  const [partQty, setPartQty] = useState(1)
  const [partPrice, setPartPrice] = useState(0)

  const submitTaskRequest = async (url, options) => {
    try {
      const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`)
      await onRefresh()
      return true
    } catch (error) {
      showToast(error.message, 'error')
      return false
    }
  }

  const updateStatus = (status) => submitTaskRequest(`/api/tasks/${task.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
  const addChecklistItem = async () => {
    if (!newChecklist.trim()) return
    if (await submitTaskRequest(`/api/tasks/${task.id}/checklists`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: newChecklist }) })) setNewChecklist('')
  }
  const toggleChecklist = (itemId, completed) => submitTaskRequest(`/api/tasks/${task.id}/checklists/${itemId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completed: !completed }) })
  const clockIn = () => submitTaskRequest(`/api/tasks/${task.id}/clock-in`, { method: 'POST' })
  const clockOut = () => submitTaskRequest(`/api/tasks/${task.id}/clock-out`, { method: 'POST' })
  const captureGps = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const saved = await submitTaskRequest(`/api/tasks/${task.id}/checkin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }) })
      if (saved) showToast('GPS coordinates logged!', 'success')
    }, (error) => showToast(error.message, 'error'))
  }
  const handlePhotoUpload = (event, kind = 'after') => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => submitTaskRequest(`/api/tasks/${task.id}/photos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, data_url: reader.result, caption: file.name }) })
    reader.onerror = () => showToast('Could not read the selected image.', 'error')
    reader.readAsDataURL(file)
  }
  const addPart = async () => {
    if (!partName) return
    if (await submitTaskRequest(`/api/tasks/${task.id}/parts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item_name: partName, quantity: partQty, unit_price: partPrice }) })) setPartName('')
  }
  const saveSignature = async () => {
    if (!signerName) return showToast('Please enter customer signer name', 'error')
    const canvas = document.getElementById('sig-canvas')
    const dataUrl = canvas ? canvas.toDataURL() : `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text y="35" font-family="cursive" font-size="24">${encodeURIComponent(signerName)}</text></svg>`
    if (await submitTaskRequest(`/api/tasks/${task.id}/signature`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signature_data: dataUrl, signed_by: signerName }) })) showToast('Signature captured!', 'success')
  }

  return (
    <div className="stack-lg">
      <div className="row-between"><button className="btn" onClick={onBack}>← Back to Task List</button><div className="row"><a href={`/api/tasks/${task.id}/invoice`} target="_blank" rel="noreferrer" className="btn btn-sm">🖨️ Print Work Order / Invoice</a><button className="btn btn-sm" onClick={captureGps}>GPS Check-In</button></div></div>
      <div className="card card-header">
        <div><h2>Job #{task.id}: {task.customer}</h2><p className="muted">{task.location}</p><div className="row mt-sm"><span className={`badge badge-${task.priority?.toLowerCase()}`}>{task.priority}</span><span className={`status-badge status-${task.status.toLowerCase().replace(/\s+/g, '-')}`}>{task.status}</span><span>Fee: ${Number(task.fee).toFixed(2)}</span><span>Assignee: {task.assignee?.name || 'Unassigned'}</span></div></div>
        <div className="row"><>{STATUSES.map((status) => <button key={status} className={`btn btn-sm ${task.status === status ? 'btn-primary' : ''}`} onClick={() => updateStatus(status)}>{status}</button>)}</></div>
      </div>
      <div className="detail-grid">
        <div className="card"><h3>SOP Checklist (Must be complete to close)</h3><div className="row mt-sm"><input className="flex-1" type="text" placeholder="Add SOP step..." value={newChecklist} onChange={(event) => setNewChecklist(event.target.value)} /><button className="btn btn-primary btn-sm" onClick={addChecklistItem}>Add</button></div><div className="stack-sm mt-sm">{task.checklists?.map((item) => <label className="checklist-row" key={item.id}><input type="checkbox" checked={Boolean(item.completed)} onChange={() => toggleChecklist(item.id, item.completed)} /><span className={item.completed ? 'muted complete-text' : ''}>{item.title}</span></label>)}</div></div>
        <div className="card"><h3>Time Tracking</h3><div className="mt-sm">{activeTimer ? <button className="btn btn-sm danger-button" onClick={clockOut}>⏹️ Clock Out (Started: {new Date(activeTimer.started_at).toLocaleTimeString()})</button> : <button className="btn btn-sm btn-primary" onClick={clockIn}>▶️ Clock In (Start Labor Timer)</button>}</div><div className="time-log-list">{task.time_logs?.map((log) => <div className="time-log-row" key={log.id}><strong>{log.user_name || 'Worker'}</strong>: {log.duration_seconds ? `${Math.round(log.duration_seconds / 60)} mins` : 'In progress...'}</div>)}</div></div>
      </div>
      <div className="detail-grid">
        <div className="card"><h3>Parts & Materials Used</h3><div className="row mt-sm"><input className="flex-2" type="text" placeholder="Item name" value={partName} onChange={(event) => setPartName(event.target.value)} /><input className="input-qty" type="number" placeholder="Qty" value={partQty} onChange={(event) => setPartQty(Number(event.target.value))} /><input className="input-price" type="number" placeholder="$ Price" value={partPrice} onChange={(event) => setPartPrice(Number(event.target.value))} /><button className="btn btn-sm btn-primary" onClick={addPart}>Add</button></div><div>{task.parts?.map((part) => <div className="part-row" key={part.id}><span>{part.quantity}x {part.item_name}</span><span>${(part.quantity * part.unit_price).toFixed(2)}</span></div>)}</div></div>
        <div className="card"><h3>Job Proof Photos & Receipts</h3><div className="row mt-sm"><label className="btn btn-sm">Before Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(event) => handlePhotoUpload(event, 'before')} /></label><label className="btn btn-sm">After Photo <input type="file" accept="image/*" capture="environment" hidden onChange={(event) => handlePhotoUpload(event, 'after')} /></label><label className="btn btn-sm">Receipt <input type="file" accept="image/*" hidden onChange={(event) => handlePhotoUpload(event, 'receipt')} /></label></div><div className="photo-strip">{task.photos?.map((photo) => <div key={photo.id}><img className="job-photo" src={photo.data_url} alt="Job photo" /><span className="photo-kind">{photo.kind}</span></div>)}</div></div>
      </div>
      <div className="card"><h3>Customer Sign-Off & Public Magic Link</h3><p className="muted small-text">Public Read-Only Portal URL: <a href={`/api/portal/${task.portal_token}`} target="_blank" rel="noreferrer">/api/portal/{task.portal_token}</a></p>{task.signed_by ? <div><p><strong>Signed by:</strong> {task.signed_by} at {task.signed_at}</p>{task.signature_data && <img src={task.signature_data} height="60" alt="Signature" />}</div> : <div className="row mt-sm"><input type="text" placeholder="Signer Full Name" value={signerName} onChange={(event) => setSignerName(event.target.value)} /><button className="btn btn-sm btn-primary" onClick={saveSignature}>Capture Digital Signature</button></div>}</div>
    </div>
  )
}
