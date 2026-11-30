import React, { useCallback, useEffect, useState } from 'react'

export function DatabaseRowModal({ mode, row, columns, error, onClose, onSave, saving }) {
  const editableColumns = columns.filter((column) => !(mode === 'edit' && column.pk) && !/password_hash|serial_hash|token_hash|reset_token_hash|totp_secret|secret/i.test(column.name) && !String(column.type || '').toUpperCase().includes('BLOB'))
  const [values, setValues] = useState(() => Object.fromEntries(editableColumns.map((column) => [column.name, row?.[column.name] == null ? '' : String(row[column.name])])))
  const submit = (event) => {
    event.preventDefault()
    const result = {}
    for (const column of editableColumns) {
      const value = values[column.name] ?? ''
      if (mode === 'add' && value === '') continue
      if (value === '' && !column.notnull) result[column.name] = null
      else if (/(INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/i.test(column.type || '')) {
        const numeric = Number(value)
        if (!Number.isFinite(numeric)) return
        result[column.name] = numeric
      } else result[column.name] = value
    }
    onSave(result)
  }
  return <div className="modal-overlay" onClick={onClose}><div className="modal-box" role="dialog" aria-modal="true" aria-label={mode === 'add' ? 'Add database row' : 'Edit database row'} onClick={(event) => event.stopPropagation()}><h3>{mode === 'add' ? 'Add database row' : 'Edit database row'}</h3>{error && <p role="alert" className="form-error">{error}</p>}<form className="modal-form mt-sm" onSubmit={submit}>{editableColumns.map((column) => <label className="stack-sm" key={column.name}><span>{column.name}{column.notnull && !column.dflt_value && mode === 'add' ? ' *' : ''} <small className="muted">{column.type || 'ANY'}</small></span><input name={column.name} type={/(INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/i.test(column.type || '') ? 'number' : 'text'} required={Boolean(mode === 'add' && column.notnull && !column.dflt_value)} value={values[column.name]} onChange={(event) => setValues((current) => ({ ...current, [column.name]: event.target.value }))} /></label>)}<div className="modal-actions"><button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : mode === 'add' ? 'Add Row' : 'Save Changes'}</button></div></form></div></div>
}

export default function DatabaseInspector() {
  const [tables, setTables] = useState([])
  const [metrics, setMetrics] = useState(null)
  const [selectedTable, setSelectedTable] = useState('')
  const [tableData, setTableData] = useState(null)
  const [view, setView] = useState('data')
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('')
  const [sortDir, setSortDir] = useState('asc')
  const [refresh, setRefresh] = useState(0)
  const [loadingTables, setLoadingTables] = useState(true)
  const [loadingRows, setLoadingRows] = useState(false)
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

  const requestJson = useCallback(async (url, options = {}) => {
    const response = await fetch(url, { ...options, credentials: 'same-origin' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const requestError = new Error(data.error || `Request failed (${response.status}).`)
      requestError.code = data.code
      throw requestError
    }
    return data
  }, [])

  const handleError = (requestError) => {
    if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') {
      setNeedsReauth(true)
      setReauthError('')
    } else setError(requestError.message)
  }

  useEffect(() => {
    let active = true
    requestJson('/api/admin/db/tables').then((data) => { if (active) { setTables(data.tables); setSelectedTable((current) => current || data.tables[0]?.name || '') } }).catch((requestError) => active && handleError(requestError)).finally(() => active && setLoadingTables(false))
    requestJson('/api/admin/db/metrics').then((data) => active && setMetrics(data.metrics)).catch((requestError) => active && handleError(requestError))
    return () => { active = false }
  }, [requestJson, refresh])

  useEffect(() => {
    if (!selectedTable || needsReauth) return undefined
    let active = true
    setLoadingRows(true)
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize), search, sortDir })
    if (sortBy) params.set('sortBy', sortBy)
    requestJson(`/api/admin/db/tables/${encodeURIComponent(selectedTable)}?${params}`).then((data) => {
      if (!active) return
      setTableData(data)
      if (data.total > 0 && page * pageSize >= data.total) setPage(Math.max(0, Math.ceil(data.total / pageSize) - 1))
    }).catch((requestError) => active && handleError(requestError)).finally(() => active && setLoadingRows(false))
    return () => { active = false }
  }, [selectedTable, page, search, sortBy, sortDir, refresh, needsReauth, requestJson])

  const refreshInspector = () => setRefresh((value) => value + 1)
  const saveRow = async (row) => {
    setSavingRow(true); setEditorError('')
    try {
      const add = editor.mode === 'add'; const primary = tableData.primaryKey[0]
      const url = add ? `/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows` : `/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(editor.row[primary]))}`
      await requestJson(url, { method: add ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row }) })
      setEditor(null); refreshInspector()
    } catch (requestError) { if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') handleError(requestError); else setEditorError(requestError.message) }
    finally { setSavingRow(false) }
  }
  const deleteRow = async () => {
    setSavingRow(true); setDeleteError('')
    try { await requestJson(`/api/admin/db/tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(deleteTarget.id))}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmDelete: true }) }); setDeleteTarget(null); refreshInspector() }
    catch (requestError) { if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') handleError(requestError); else setDeleteError(requestError.message) }
    finally { setSavingRow(false) }
  }
  const runSql = async (event) => {
    event.preventDefault(); setSqlError(''); setSqlResult(null); setSqlBusy(true)
    try { const result = await requestJson('/api/admin/db/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql, confirmWrite }) }); setSqlResult(result); setConfirmWrite(false); if (result.type !== 'SELECT') refreshInspector() }
    catch (requestError) { if (requestError.code === 'SUPERUSER_REAUTH_REQUIRED') handleError(requestError); else setSqlError(requestError.message) }
    finally { setSqlBusy(false) }
  }
  const downloadBackup = async () => {
    setBackupBusy(true); setError('')
    try { const response = await fetch('/api/admin/db/backup', { credentials: 'same-origin' }); if (!response.ok) throw new Error('Backup failed'); const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = 'taskit-backup.sqlite'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
    catch (requestError) { handleError(requestError) }
    finally { setBackupBusy(false) }
  }
  const reauthenticate = async (event) => {
    event.preventDefault(); setReauthBusy(true); setReauthError('')
    try { await requestJson('/api/auth/reauth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: reauthPassword }) }); setReauthPassword(''); setNeedsReauth(false); refreshInspector() }
    catch (requestError) { setReauthError(requestError.message) }
    finally { setReauthBusy(false) }
  }

  const protectedTable = ['sessions', 'audit_log'].includes(selectedTable)
  const canEditRows = !protectedTable && tableData?.primaryKey.length === 1
  const pageCount = tableData ? Math.max(1, Math.ceil(tableData.total / pageSize)) : 1

  return <section className="card stack-md">
    <div><h3>Database Inspector</h3><p className="muted">Superuser-only tools for the SQLite database.</p></div>
    {metrics && <div className="grid-cols-4">{[['Website views', metrics.websiteViews], ['Logins', metrics.logins], ['Worker accounts', metrics.workerAccounts], ['Admin accounts', metrics.adminAccounts], ['Superuser accounts', metrics.superuserAccounts], ['Online accounts', metrics.onlineAccounts], ['Active accounts', metrics.activeAccounts], ['Companies', metrics.companies], ['Total accounts', metrics.totalAccounts], ['Tasks', metrics.tasks]].map(([label, value]) => <div className="card" key={label}><span className="muted">{label}</span><strong className="metric-value">{Number(value || 0).toLocaleString()}</strong></div>)}</div>}
    {needsReauth ? <form className="card stack-sm reauth-card" onSubmit={reauthenticate}><h4>Confirm superuser access</h4><p className="muted">Database access requires confirmation every 15 minutes.</p>{reauthError && <p role="alert" className="form-error">{reauthError}</p>}<input type="password" required value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} /><button type="submit" className="btn btn-primary" disabled={reauthBusy}>{reauthBusy ? 'Confirming…' : 'Confirm and continue'}</button></form> : <div className="db-inspector-layout">
      <aside className="card db-table-sidebar"><button type="button" className="btn btn-sm full-width" onClick={downloadBackup} disabled={backupBusy}>{backupBusy ? 'Preparing backup…' : 'Download .sqlite Backup'}</button><h4>Tables ({tables.length})</h4><div className="table-picker">{tables.map((table) => <button type="button" key={table.name} onClick={() => { setSelectedTable(table.name); setTableData(null); setPage(0); setSortBy(''); setSearch('') }} className={`btn btn-sm row-between ${selectedTable === table.name ? 'btn-primary' : ''}`}><span>{table.name}</span><span>{table.rowCount}</span></button>)}</div></aside>
      <div className="stack-sm"><div className="row"><button type="button" className={view === 'data' ? 'tab-selected' : 'tab'} onClick={() => setView('data')}>Data Grid</button><button type="button" className={view === 'sql' ? 'tab-selected' : 'tab'} onClick={() => setView('sql')}>SQL Console</button></div>{error && <p role="alert" className="form-error">{error}</p>}
        {view === 'data' ? <><div className="row-between"><div><h4>{selectedTable || 'Select a table'}</h4>{tableData && <small className="muted">{tableData.total} rows · {tableData.columns.length} columns</small>}</div><div className="row"><input aria-label="Search table rows" placeholder="Search rows…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} /><button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditorError(''); setEditor({ mode: 'add', row: {} }) }} disabled={!selectedTable || protectedTable}>Add Row</button></div></div>
          <div className="table-container"><table><thead><tr>{tableData?.columns.map((column) => <th key={column.name}><button type="button" disabled={/password_hash|serial_hash|token_hash|reset_token_hash|totp_secret|secret/i.test(column.name)} onClick={() => { setSortDir((direction) => sortBy === column.name && direction === 'asc' ? 'desc' : 'asc'); setSortBy(column.name) }}>{column.name}{sortBy === column.name ? ` ${sortDir === 'asc' ? '(asc)' : '(desc)'}` : ''}</button></th>)}{canEditRows && <th>Actions</th>}</tr></thead><tbody>{tableData?.rows.map((row, rowIndex) => { const primary = tableData.primaryKey[0]; return <tr key={String(row[primary] ?? rowIndex)}>{tableData.columns.map((column) => <td key={column.name}>{row[column.name] === null ? <span className="muted">NULL</span> : String(row[column.name] ?? '')}</td>)}{canEditRows && <td><div className="row"><button type="button" className="btn btn-sm" onClick={() => { setEditorError(''); setEditor({ mode: 'edit', row }) }}>Edit</button><button type="button" className="btn btn-sm" onClick={() => { setDeleteError(''); setDeleteTarget({ id: row[primary], label: String(row[primary]) }) }}>Delete</button></div></td>}</tr> })}{loadingRows && <tr><td colSpan={(tableData?.columns.length || 1) + (canEditRows ? 1 : 0)}>Loading rows…</td></tr>}</tbody></table></div>
          <div className="row-between"><small className="muted">{tableData ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, tableData.total)} of ${tableData.total}` : '0 rows'}</small><div className="row"><button type="button" className="btn btn-sm" disabled={page === 0 || loadingRows} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button><span>{page + 1}/{pageCount}</span><button type="button" className="btn btn-sm" disabled={page + 1 >= pageCount || loadingRows} onClick={() => setPage((value) => value + 1)}>Next</button></div></div></> : <form className="stack-sm" onSubmit={runSql}><p className="muted">SELECT results can include sensitive values. Writes require confirmation.</p><textarea aria-label="SQL query" rows="8" value={sql} onChange={(event) => setSql(event.target.value)} /><label className="row"><input type="checkbox" checked={confirmWrite} onChange={(event) => setConfirmWrite(event.target.checked)} />Confirm write statements</label><button type="submit" className="btn btn-primary" disabled={sqlBusy}>{sqlBusy ? 'Running…' : 'Run SQL'}</button>{sqlError && <p role="alert" className="form-error">{sqlError}</p>}{sqlResult && <small className="muted">{sqlResult.type === 'SELECT' ? `${sqlResult.rowCount} rows returned` : `${sqlResult.changes} row(s) affected`} · {sqlResult.durationMs} ms</small>}</form>}</div>
    </div>}
    {editor && tableData && <DatabaseRowModal mode={editor.mode} row={editor.row} columns={tableData.columns} error={editorError} onClose={() => setEditor(null)} onSave={saveRow} saving={savingRow} />}
    {deleteTarget && <div className="modal-overlay" onClick={() => setDeleteTarget(null)}><div className="modal-box" role="dialog" aria-modal="true" aria-label="Delete database row" onClick={(event) => event.stopPropagation()}><h3>Delete database row?</h3><p>This permanently deletes row {deleteTarget.label} from <strong>{selectedTable}</strong>.</p>{deleteError && <p role="alert" className="form-error">{deleteError}</p>}<div className="modal-actions"><button type="button" className="btn" onClick={() => setDeleteTarget(null)} disabled={savingRow}>Cancel</button><button type="button" className="btn btn-primary" onClick={deleteRow} disabled={savingRow}>{savingRow ? 'Deleting…' : 'Delete Row'}</button></div></div></div>}
  </section>
}
