import { useToast } from '../components/Toast.jsx'

const fetchJson = async (url, options = {}) => {
  const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store' })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`)
  return data
}

export default function InventoryView({ items, onRefresh, onNewItem }) {
  const showToast = useToast()
  const updateStock = async (id, quantity) => {
    try {
      await fetchJson(`/api/inventory/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity }),
      })
      await onRefresh()
    } catch (error) {
      showToast(error.message, 'error')
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <h2>Equipment Expenses</h2>
        <button className="btn btn-primary" onClick={onNewItem}>+ Add Equipment Expense</button>
      </div>
      <div className="inventory-summary-grid">
        <div className="card">
          <small className="muted">Total Pieces</small>
          <h3>{items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}</h3>
        </div>
        <div className="card">
          <small className="muted">Total Cost</small>
          <h3>${items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unit_cost || 0), 0).toFixed(2)}</h3>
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
            {items.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.name}</strong></td>
                <td>${Number(item.unit_cost).toFixed(2)}</td>
                <td>{item.purchased_by || '-'}</td>
                <td>{item.quantity}</td>
                <td>{item.quantity}</td>
                <td>${(Number(item.quantity) * Number(item.unit_cost)).toFixed(2)}</td>
                <td className="row">
                  <button className="btn btn-sm" onClick={() => updateStock(item.id, Math.max(0, item.quantity - 1))}>-1</button>
                  <button className="btn btn-sm" onClick={() => updateStock(item.id, item.quantity + 1)}>+1</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
