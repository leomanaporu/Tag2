import { useEffect, useState } from 'react'
import taskitLogo from './assets/taskit-logo.jpg'
import './public-site.css'

const features = [
  ['01', 'Shared task records', 'Keep schedules, work notes, status updates and job history together.'],
  ['02', 'Customer records', 'Organize customer contacts, sites and service history in one place.'],
  ['03', 'Inventory tracking', 'Track parts and supplies alongside the work that uses them.'],
  ['04', 'Server-enforced roles', 'Give admins and workers the access they need, enforced by the server.'],
  ['05', 'Private company workspace', 'Each company works in its own isolated workspace.'],
  ['06', 'Worker sign-up with approval', 'Workers can request access with a company serial; an admin approves each account.'],
]

const formatCurrency = (amount, currency, maximumFractionDigits = 0) => new Intl.NumberFormat('en', {
  style: 'currency',
  currency,
  maximumFractionDigits,
}).format(amount)

function SiteHeader() {
  return (
    <header className="public-header">
      <div className="public-container public-header-inner">
        <a className="public-brand" href="/" aria-label="TaskIT home">
          <img src={taskitLogo} alt="TaskIT" />
        </a>
        <nav className="public-nav" aria-label="Main navigation">
          <a href="/#features">Features</a>
          <a href="/#how-it-works">How it works</a>
          <a href="/pricing">Pricing</a>
          <a className="public-nav-signin" href="/login">Sign in</a>
          <a className="public-button public-button-primary public-nav-cta" href="/register">Start free trial</a>
        </nav>
      </div>
    </header>
  )
}

function SiteFooter() {
  return (
    <footer className="public-footer">
      <div className="public-container public-footer-inner">
        <a className="public-footer-brand" href="/">TaskIT</a>
        <p>One shared workspace for service teams.</p>
        <nav aria-label="Legal and contact">
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href="/contact">Contact</a>
        </nav>
      </div>
    </footer>
  )
}

function PageFrame({ children }) {
  return (
    <div className="public-site">
      <a className="public-skip-link" href="#main">Skip to content</a>
      <SiteHeader />
      <main id="main" className="public-main">{children}</main>
      <SiteFooter />
    </div>
  )
}

function PricingCards() {
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/pricing', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || `Pricing request failed (${response.status}).`)
        if (!Array.isArray(data.plans)) throw new Error('The pricing response was incomplete.')
        setPlans(data.plans)
      })
      .catch((fetchError) => {
        if (fetchError.name !== 'AbortError') setError(fetchError.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [])

  if (loading) return <p className="public-pricing-status" role="status">Loading current pricing…</p>
  if (error) return <p className="public-pricing-status" role="alert">Could not load pricing. {error}</p>

  return (
    <div className="public-pricing-grid">
      {plans.map((plan) => {
        const isYearly = plan.period === '12m'
        const periodLabel = plan.months === 12 ? '1 year' : `${plan.months} ${plan.months === 1 ? 'month' : 'months'}`
        return (
          <article className={`public-price-card${isYearly ? ' public-price-card-featured' : ''}`} key={plan.period}>
            <div className="public-price-badges">
              {isYearly && <span className="public-price-badge">Best value</span>}
              {plan.discountPercent > 0 && <span className="public-price-badge">Save {plan.discountPercent}%</span>}
            </div>
            <h3>{periodLabel}</h3>
            <p className="public-price-term">
              {plan.months === 1 ? 'Billed monthly' : `Billed every ${plan.months} months`}
            </p>
            <p className="public-price-total">
              <strong>{formatCurrency(plan.amountMajor, plan.currency)}</strong>
              <span> total</span>
            </p>
            <p className="public-price-average">
              About {formatCurrency(plan.amountMajor / plan.months, plan.currency, 2)} per month
            </p>
            <a className="public-button public-button-primary public-price-action" href="/register">
              Start free trial
            </a>
          </article>
        )
      })}
    </div>
  )
}

function HomePage() {
  return (
    <PageFrame>
      <section className="public-hero public-container">
        <div className="public-hero-copy">
          <p className="public-eyebrow">FIELD SERVICE OPERATIONS</p>
          <h1>Run your service business from one shared workspace.</h1>
          <p className="public-hero-description">
            Bring jobs, customers, inventory and your team together in a workspace built for service businesses.
          </p>
          <div className="public-hero-actions">
            <a className="public-button public-button-primary" href="/register">Start 3-day free trial</a>
            <a className="public-button public-button-secondary" href="/login">Sign in</a>
          </div>
          <p className="public-existing-note">Already a TaskIT client? <a href="/login">Keep using your existing sign-in.</a></p>
        </div>
        <div className="public-hero-preview" aria-label="Example shared workspace">
          <div className="public-preview-heading">
            <span className="public-preview-dot" aria-hidden="true" />
            <span>Today’s service workspace</span>
          </div>
          <div className="public-preview-row">
            <span><strong>Scheduled jobs</strong><small>One shared task list</small></span>
            <b>08</b>
          </div>
          <div className="public-preview-row">
            <span><strong>Customer records</strong><small>Sites and service history</small></span>
            <b>24</b>
          </div>
          <div className="public-preview-row">
            <span><strong>Team access</strong><small>Admins and approved workers</small></span>
            <b>12</b>
          </div>
          <p className="public-preview-footnote">Private workspace · shared records · clear roles</p>
        </div>
      </section>

      <section className="public-section public-container" id="features">
        <div className="public-section-heading">
          <p className="public-eyebrow">BUILT FOR THE WAY YOU WORK</p>
          <h2>One place for the work behind every service call.</h2>
        </div>
        <div className="public-feature-grid">
          {features.map(([number, title, description]) => (
            <article className="public-feature-card" key={title}>
              <span className="public-feature-number" aria-hidden="true">{number}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="public-section public-how-section" id="how-it-works">
        <div className="public-container">
          <div className="public-section-heading">
            <p className="public-eyebrow">GET STARTED</p>
            <h2>Three steps to a more connected team.</h2>
          </div>
          <ol className="public-steps">
            <li><span>01</span><h3>Register</h3><p>Create your company workspace and verify your email.</p></li>
            <li><span>02</span><h3>Try it free for 3 days</h3><p>Set up your team, customers, tasks and inventory.</p></li>
            <li><span>03</span><h3>Pick a plan</h3><p>Choose monthly or a longer billing period when your trial ends.</p></li>
          </ol>
        </div>
      </section>

      <section className="public-section public-container" id="pricing">
        <div className="public-section-heading public-pricing-heading">
          <div>
            <p className="public-eyebrow">SIMPLE PRICING</p>
            <h2>Choose the billing period that works for you.</h2>
          </div>
          <a className="public-text-link" href="/pricing">View pricing details</a>
        </div>
        <PricingCards />
        <p className="public-pricing-note">Every plan includes shared tasks, customer records, inventory tracking and worker accounts.</p>
      </section>

      <section className="public-existing-strip public-container">
        <div>
          <p className="public-eyebrow">ALREADY A CLIENT?</p>
          <h2>Already using TaskIT?</h2>
          <p>Your existing workspace is still here. Sign in with your current account.</p>
        </div>
        <a className="public-button public-button-secondary" href="/login">Go to sign in</a>
      </section>
    </PageFrame>
  )
}

function PricingPage() {
  return (
    <PageFrame>
      <section className="public-page-heading public-container">
        <p className="public-eyebrow">TASKIT PRICING</p>
        <h1>Plans for your service business.</h1>
        <p>Start with a 3-day free trial, then choose the billing period that fits your team.</p>
      </section>
      <section className="public-section public-container public-pricing-page">
        <PricingCards />
        <p className="public-pricing-note">Every plan includes shared tasks, customer records, inventory tracking and worker accounts.</p>
      </section>
    </PageFrame>
  )
}

function RegisterPage() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const handleSubmit = async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: formData.get('companyName'),
          name: formData.get('name'),
          email: formData.get('email'),
          password: formData.get('password'),
          termsAccepted: formData.get('termsAccepted') === 'true',
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Registration request failed (${response.status}).`)
      form.reset()
      setNotice(data.message || 'Check your email for a verification link.')
    } catch (submitError) {
      setError(submitError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageFrame>
      <section className="public-form-layout public-container">
        <div className="public-form-intro">
          <p className="public-eyebrow">START YOUR FREE TRIAL</p>
          <h1>Set up your company workspace.</h1>
          <p>Your 3-day trial starts after you verify your email. No payment details are needed to register.</p>
          <p className="public-existing-note">Already have an account? <a href="/login">Sign in instead.</a></p>
        </div>
        <form className="public-register-form" onSubmit={handleSubmit}>
          <label htmlFor="register-company">Company name</label>
          <input id="register-company" name="companyName" autoComplete="organization" required maxLength={100} />
          <label htmlFor="register-name">Your name</label>
          <input id="register-name" name="name" autoComplete="name" required maxLength={100} />
          <label htmlFor="register-email">Work email</label>
          <input id="register-email" name="email" type="email" autoComplete="email" required maxLength={254} />
          <label htmlFor="register-password">Password</label>
          <input id="register-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required />
          <small>Use at least 12 characters.</small>
          <label className="public-consent">
            <input type="checkbox" name="termsAccepted" value="true" required />
            <span>I agree to the <a href="/terms">Terms</a> and acknowledge the <a href="/privacy">Privacy Policy</a>.</span>
          </label>
          <button className="public-button public-button-primary" type="submit" disabled={busy}>
            {busy ? 'Sending verification email…' : 'Start 3-day free trial'}
          </button>
          {error && <p className="public-form-notice" role="alert">{error}</p>}
          {notice && <p className="public-form-notice" role="status">{notice}</p>}
        </form>
      </section>
    </PageFrame>
  )
}

function VerifyEmailPage() {
  const token = new URLSearchParams(window.location.search).get('token')
  const [status, setStatus] = useState(token ? 'loading' : 'error')
  const [message, setMessage] = useState(token ? 'Verifying your email address…' : 'This verification link is invalid or expired.')

  useEffect(() => {
    if (!token) return undefined
    const controller = new AbortController()
    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || 'Email verification failed.')
        setStatus('success')
        setMessage(data.message || 'Your email is verified and your trial has started.')
      })
      .catch((verificationError) => {
        if (verificationError.name !== 'AbortError') {
          setStatus('error')
          setMessage(verificationError.message)
        }
      })
    return () => controller.abort()
  }, [token])

  return (
    <PageFrame>
      <section className="public-verify-card public-container">
        <p className="public-eyebrow">EMAIL VERIFICATION</p>
        <h1>{status === 'success' ? 'You’re all set.' : status === 'error' ? 'We couldn’t verify that link.' : 'Verify your email address.'}</h1>
        <p className="public-verify-message" role={status === 'error' ? 'alert' : 'status'}>{message}</p>
        {status === 'success' && <a className="public-button public-button-primary" href="/login">Go to sign in</a>}
        {status === 'error' && <a className="public-button public-button-secondary" href="/register">Return to registration</a>}
      </section>
    </PageFrame>
  )
}

function LegalPage({ page }) {
  const isTerms = page === 'terms'
  return (
    <PageFrame>
      <article className="public-legal-card public-container">
        <p className="public-eyebrow">TASKIT {isTerms ? 'TERMS' : 'PRIVACY'}</p>
        <h1>{isTerms ? 'Terms of service' : 'Privacy policy'}</h1>
        <p className="public-legal-placeholder">Draft placeholder — replace this text with your final {isTerms ? 'terms' : 'privacy policy'} before launch.</p>
        {isTerms ? (
          <>
            <h2>Using TaskIT</h2>
            <p>Describe the terms for creating an account, using a company workspace, and inviting or approving team members.</p>
            <h2>Trials and subscriptions</h2>
            <p>Describe the 3-day trial, subscription periods, billing, cancellation and access after a plan expires.</p>
            <h2>Contact</h2>
            <p>Contact details will be added before launch.</p>
          </>
        ) : (
          <>
            <h2>Information in your workspace</h2>
            <p>Describe the account, customer, task, inventory and team information stored by TaskIT.</p>
            <h2>How information is used</h2>
            <p>Describe account operation, email verification, support and subscription processing.</p>
            <h2>Retention and contact</h2>
            <p>Describe retention, deletion requests and how users can contact you about privacy.</p>
          </>
        )}
      </article>
    </PageFrame>
  )
}

function ContactPage() {
  return (
    <PageFrame>
      <section className="public-legal-card public-container">
        <p className="public-eyebrow">CONTACT</p>
        <h1>Contact TaskIT</h1>
        <p className="public-legal-placeholder">Add your support email or contact form here before launch.</p>
        <a className="public-button public-button-secondary" href="/">Back to home</a>
      </section>
    </PageFrame>
  )
}

function NotFoundPage() {
  return (
    <PageFrame>
      <section className="public-legal-card public-container">
        <p className="public-eyebrow">PAGE NOT FOUND</p>
        <h1>We couldn’t find that page.</h1>
        <a className="public-button public-button-primary" href="/">Go to TaskIT home</a>
      </section>
    </PageFrame>
  )
}

export default function PublicSite({ page }) {
  useEffect(() => {
    const savedTheme = localStorage.getItem('taskit_theme')
    if (['dark', 'light', 'high-contrast'].includes(savedTheme)) {
      document.documentElement.setAttribute('data-theme', savedTheme)
    }
    const pageTitle = {
      home: 'TaskIT | Service business workspace',
      pricing: 'Pricing | TaskIT',
      register: 'Start a free trial | TaskIT',
      terms: 'Terms | TaskIT',
      privacy: 'Privacy | TaskIT',
      contact: 'Contact | TaskIT',
      'verify-email': 'Verify your email | TaskIT',
    }[page] || 'TaskIT'
    document.title = pageTitle
  }, [page])

  if (page === 'home') return <HomePage />
  if (page === 'pricing') return <PricingPage />
  if (page === 'register') return <RegisterPage />
  if (page === 'terms' || page === 'privacy') return <LegalPage page={page} />
  if (page === 'contact') return <ContactPage />
  if (page === 'verify-email') return <VerifyEmailPage />
  return <NotFoundPage />
}
