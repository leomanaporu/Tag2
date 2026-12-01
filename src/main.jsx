import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { ToastProvider } from './components/Toast.jsx'
import PublicSite from './PublicSite.jsx'

const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
const publicPages = {
  '/': 'home',
  '/pricing': 'pricing',
  '/register': 'register',
  '/verify-email': 'verify-email',
  '/terms': 'terms',
  '/privacy': 'privacy',
  '/contact': 'contact',
}
const isAppRoute = pathname === '/login' || pathname === '/app' || pathname.startsWith('/app/')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      {isAppRoute ? <App /> : <PublicSite page={publicPages[pathname]} />}
    </ToastProvider>
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  }, { once: true })
}
