import React, { useEffect, useState } from 'react'
import { useToast } from '../components/Toast.jsx'

export function DispatchView({ tasks, onOpenTask }) {
  const [workload, setWorkload] = useState([])
  useEffect(() => { let active = true; fetch('/api/dispatch/workload', { credentials: 'same-origin', cache: 'no-store' }).then((response) => response.json()).then((data) => { if (active) setWorkload(data.workload || []) }).catch(() => {}); return () => { active = false } }, [])
  return <div className="stack-lg"><h2>Scheduling & Dispatch Board</h2><div className="grid-cols-4">{workload.map((item) => <div key={item.user_id} className="card"><h4>{item.name}</h4><p className="muted">Skills: {item.skills?.join(', ') || 'General'}</p><strong>{item.active_tasks}</strong> active jobs</div>)}</div><div className="card table-container"><table><thead><tr><th>Date</th><th>Task</th><th>Customer</th><th>Assignee</th><th>Status</th><th>Actions</th></tr></thead><tbody>{tasks.map((task) => <tr key={task.id}><td>{task.date}</td><td>#{task.id}</td><td>{task.customer}</td><td>{task.assignee?.name || 'Unassigned'}</td><td><span className="status-badge">{task.status}</span></td><td><button className="btn btn-sm" onClick={() => onOpenTask(task.id)}>View</button></td></tr>)}</tbody></table></div></div>
}

export function QuotesView({ quotes, onRefresh, onNewQuote }) {
  const showToast = useToast()
  const convertQuote = async (id) => { try { const response = await fetch(`/api/quotes/${id}/convert`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Could not convert quote.') ; showToast('Converted directly to active task!', 'success'); await onRefresh() } catch (error) { showToast(error.message, 'error') } }
  return <div className="stack"><div className="row-between"><h2>Cost Estimates & Quotes</h2><button className="btn btn-primary" onClick={onNewQuote}>+ Draft Quote</button></div><div className="table-container"><table><thead><tr><th>#</th><th>Title</th><th>Subtotal</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{quotes.map((quote) => <tr key={quote.id}><td>#{quote.id}</td><td><strong>{quote.title}</strong></td><td>${Number(quote.subtotal).toFixed(2)}</td><td>${Number(quote.total).toFixed(2)}</td><td>{quote.status}</td><td>{quote.status !== 'Converted' && <button className="btn btn-sm btn-primary" onClick={() => convertQuote(quote.id)}>Convert to Job</button>}</td></tr>)}</tbody></table></div></div>
}

export default function CrmView({ quotes, customers, tasks, users, onRefresh, onOpenTask, onNewQuote }) {
  return <div className="stack-lg"><h1>CRM</h1><section className="card"><h2>Customers</h2><div className="table-container"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th></tr></thead><tbody>{customers.map((customer) => <tr key={customer.id}><td><strong>{customer.name}</strong></td><td>{customer.email}</td><td>{customer.phone}</td></tr>)}</tbody></table></div></section><QuotesView quotes={quotes} onRefresh={onRefresh} onNewQuote={onNewQuote} /><DispatchView tasks={tasks} users={users} onOpenTask={onOpenTask} /></div>
}
