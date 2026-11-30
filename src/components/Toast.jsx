import React, { createContext, useCallback, useContext, useRef, useState } from 'react'

const ToastContext = createContext(null)

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const timers = useRef(new Map())

  const dismiss = useCallback((id) => {
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
    timers.current.delete(id)
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const showToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`
    setToasts((current) => [...current, { id, message, type }])
    const duration = type === 'error' ? 7000 : 4000
    timers.current.set(id, setTimeout(() => dismiss(id), duration))
  }, [dismiss])

  const pause = useCallback((id) => {
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
  }, [])

  const resume = useCallback((id, type) => {
    timers.current.set(id, setTimeout(() => dismiss(id), type === 'error' ? 7000 : 4000))
  }, [dismiss])

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="toast-region" role="region" aria-label="Notifications">
        <div aria-live="polite" aria-atomic="false">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`toast toast-${toast.type}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
              onMouseEnter={() => pause(toast.id)}
              onMouseLeave={() => resume(toast.id, toast.type)}
              onFocus={() => pause(toast.id)}
              onBlur={() => resume(toast.id, toast.type)}
            >
              <span>{toast.message}</span>
              <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(toast.id)}>×</button>
            </div>
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used within ToastProvider')
  return context.showToast
}
