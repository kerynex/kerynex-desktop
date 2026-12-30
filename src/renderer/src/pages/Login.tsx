import PasswordRecovery from './PasswordRecovery'
import ServiceNotices from '@/components/ServiceNotices'
import { useState, useCallback, useRef, useEffect } from 'react'
import appIcon from '@/assets/kerynex.svg'
import { authClient } from '@/lib/network/rpc-client'
import { getDeviceInput } from '@/lib/network/device'
import { logger } from '@/lib/logger'
import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { Globe, ChevronDown, Loader2, ServerCog } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { ServiceConfigDialog } from '@/components/ServiceConfigEditor'

type Tab = 'phone' | 'email'
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function LanguageSelector() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { locale, supportedLocales, getLocaleLabel, setLocale } = useI18n()

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[var(--login-text-muted)] hover:bg-[var(--login-primary-light)] transition-colors outline-none"
      >
        <Globe size={14} />
        <span>{getLocaleLabel(locale)}</span>
        <ChevronDown
          size={12}
          className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 py-1 min-w-[120px] rounded-lg bg-[var(--login-card-bg)] border border-[var(--login-border)] shadow-lg z-50">
          {supportedLocales.map((l) => (
            <button
              key={l}
              type="button"
              onClick={async () => {
                await setLocale(l)
                setOpen(false)
              }}
              className={`w-full text-left px-3 py-1.5 text-xs transition-colors outline-none
                ${
                  locale === l
                    ? 'text-[var(--login-primary)] font-medium bg-[var(--login-primary-light)]'
                    : 'text-[var(--login-text-muted)] hover:bg-[var(--login-primary-light)]'
                }`}
            >
              {getLocaleLabel(l)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Login() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('phone')
  const [phone, setPhone] = useState('')
  const [countryCode, setCountryCode] = useState('+86')
  const [email, setEmail] = useState('')
  const [recovering, setRecovering] = useState(false)
  const [updated, setUpdated] = useState(false)
  const [sending, setSending] = useState(false)
  const [passwordSelected, setUsePassword] = useState(true)
  const verification = useClientConfigStore((s) => s.features.verification)
  const usePassword = !verification || passwordSelected
  const [password, setPassword] = useState('')
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''))
  const digitRefs = useRef<(HTMLInputElement | null)[]>([])
  const code = digits.join('')
  const [verifyToken, setVerifyToken] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [showServiceConfig, setShowServiceConfig] = useState(false)
  const loginConfig = useClientConfigStore((s) => s.loginConfig)
  const configLoading = useClientConfigStore((s) => s.loading)
  const blocked = useClientConfigStore((s) => s.blocked)
  const configLoaded = useClientConfigStore((s) => s.loaded)

  const phoneEnabled = loginConfig?.phoneEnabled ?? false
  const emailEnabled = loginConfig?.emailEnabled ?? false
  const loginDisabled = configLoaded && !phoneEnabled && !emailEnabled
  const activeMethodEnabled = tab === 'phone' ? phoneEnabled : emailEnabled

  const dualMode = phoneEnabled && emailEnabled
  const singleMode = configLoaded && !dualMode && !loginDisabled
  const singleModeLabel = phoneEnabled
    ? t('login.phoneLogin')
    : emailEnabled
      ? t('login.emailLogin')
      : ''
  const singleModeDesc = phoneEnabled
    ? t('login.phoneDesc')
    : emailEnabled
      ? t('login.emailDesc')
      : ''

  useEffect(() => {
    if (phoneEnabled && !emailEnabled && tab !== 'phone') {
      setTab('phone')
      return
    }
    if (emailEnabled && !phoneEnabled && tab !== 'email') {
      setTab('email')
      return
    }
    if (!activeMethodEnabled) {
      if (phoneEnabled) setTab('phone')
      else if (emailEnabled) setTab('email')
    }
  }, [activeMethodEnabled, emailEnabled, phoneEnabled, tab])

  const identityType = tab === 'phone' ? 2 : 1 // PHONE=2, EMAIL=1
  const identityValue = tab === 'phone' ? `${countryCode}${phone}` : email

  useEffect(() => {
    setVerifyToken('')
    setDigits(Array(6).fill(''))
  }, [identityValue, tab])

  useEffect(() => {
    if (!countdown) return
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const sendCode = useCallback(async () => {
    if (sending || countdown > 0 || !activeMethodEnabled) return
    if (tab === 'email' && !EMAIL_PATTERN.test(email.trim())) {
      setError(t('login.invalidEmail'))
      return
    }
    if (tab === 'phone' && !phone.trim()) {
      setError(t('login.requiredPhone'))
      return
    }
    setError('')
    try {
      setSending(true)
      const res = await authClient.requestVerifyCode({
        identityType,
        identityValue: identityValue.trim()
      })
      setVerifyToken(res.verifyToken)
      requestAnimationFrame(() => {
        digitRefs.current[0]?.focus()
      })
      setCountdown(60)
      setDigits(Array(6).fill(''))
    } catch (err) {
      logger.error('Login', 'Send code failed', err)
      setError(t('login.sendCodeFailed'))
    } finally {
      setSending(false)
    }
  }, [activeMethodEnabled, sending, countdown, email, identityType, identityValue, tab, phone, t])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeMethodEnabled) {
      setError(t('login.methodDisabled'))
      return
    }
    if (loading || sending || (usePassword ? !password || !identityValue.trim() : !code || !verifyToken)) return
    setError('')
    setLoading(true)
    try {
      const deviceInfo = getDeviceInput()
      const res = await window.auth.signIn(
        usePassword
          ? { identityType, identityValue: identityValue.trim(), password, deviceInfo }
          : { verifyToken, code, deviceInfo }
      )
      setPassword('')
      setDigits(Array(6).fill(''))
      setVerifyToken('')

      logger.info('Login', 'Sign-in completed')
      window.auth.loginSuccess(res.userId, res.isNewUser, res.expiresIn)
    } catch {
      setError(t(usePassword ? 'login.passwordFailed' : 'login.failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page h-screen flex overflow-hidden">
      {/* Left Brand Panel — 56% */}
      <div
        className="login-brand w-[56%] relative flex flex-col items-center overflow-hidden"
        style={{ justifyContent: 'center', paddingBottom: '3vh' }}
      >
        <div className="login-brand-pattern" />
        <div className="relative z-10 flex flex-col items-center select-none">
          <img src={appIcon} width={88} height={88} className="login-logo-wrap" alt="" />
          <h1 className="text-[20px] font-bold text-[var(--login-text)] tracking-tight mt-4">
            Kerynex
          </h1>
          <p className="text-[12px] text-[var(--login-text-muted)] mt-3 text-center tracking-normal leading-relaxed">
            Connect people, agents, and ideas.
          </p>
        </div>
      </div>

      {/* Right Login Panel — 44% */}
      <div className="login-right w-[44%] flex flex-col relative">
        <div className="absolute top-4 right-4 z-10">
          <LanguageSelector />
        </div>
        <button
          type="button"
          disabled={recovering || sending || loading}
          onClick={() => setShowServiceConfig(true)}
          className="absolute bottom-4 right-4 z-10 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[var(--login-text-muted)] transition-colors hover:bg-[var(--login-primary-light)]"
        >
          <ServerCog size={14} />
          {t('serverConfig.title')}
        </button>

        {/* Login Form Area */}
        <div className="flex-1 flex items-center justify-center" style={{ paddingTop: '60px' }}>
          {recovering && verification && emailEnabled ? (
            <PasswordRecovery email={email} onClose={(address, success) => {
              setEmail(address)
              setRecovering(false)
              setUsePassword(true)
              setUpdated(success)
            }} />
          ) : (
          <div className="login-card">
            {updated && <p role="status" className="text-xs text-[var(--login-primary)]">{t('login.updated')}</p>}
            {/* Tabs (dual mode) */}
            {dualMode && (
              <div className="login-tabs">
                <button
                  type="button"
                  className={`login-tab ${tab === 'phone' ? 'login-tab-active' : 'login-tab-inactive'}`}
                  disabled={sending || loading}
                  onClick={() => { setUpdated(false); setTab('phone') }}
                >
                  {t('login.phoneLogin')}
                </button>
                <button
                  type="button"
                  className={`login-tab ${tab === 'email' ? 'login-tab-active' : 'login-tab-inactive'}`}
                  disabled={sending || loading}
                  onClick={() => { setUpdated(false); setTab('email') }}
                >
                  {t('login.emailLogin')}
                </button>
              </div>
            )}

            {/* Single mode title */}
            {singleMode && (
              <div className="mb-5">
                <h2 className="text-[17px] font-semibold text-[var(--login-text)]">
                  {singleModeLabel}
                </h2>
                <p className="text-[13px] text-[var(--login-text-muted)] mt-1">{usePassword ? t('login.passwordDesc') : singleModeDesc}</p>
              </div>
            )}

            {/* Config loading */}
            {configLoading && (
              <p className="text-sm text-center text-[var(--login-text-muted)] py-8">
                {t('login.loadingConfig')}
              </p>
            )}

            {/* Login disabled */}
            {loginDisabled && (
              <div className="rounded-lg border border-[var(--login-border)] bg-[var(--login-input-bg)] px-4 py-4 text-sm text-[var(--login-text-muted)]">
                {blocked ? t('serverConfig.invalidAddress') : t('login.disabled')}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-3.5">
              {/* Phone input */}
              {!loginDisabled && tab === 'phone' && phoneEnabled && (
                <div>
                  <label className="text-[11px] font-medium text-[var(--login-text-muted)] mb-1 block">
                    {t('login.phone')}
                  </label>
                  <div className="flex gap-3">
                    <select
                      value={countryCode}
                      disabled={sending || loading}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="login-input w-[92px] shrink-0 !px-2"
                    >
                      <option value="+86">+86</option>
                      <option value="+1">+1</option>
                      <option value="+44">+44</option>
                      <option value="+81">+81</option>
                    </select>
                    <input
                      type="tel"
                      maxLength={11}
                      value={phone}
                      disabled={sending || loading}
                      onChange={(e) => {
                        setPhone(e.target.value)
                        setError('')
                      }}
                      className="login-input flex-1"
                      placeholder={t('login.phonePlaceholder')}
                    />
                  </div>
                </div>
              )}

              {/* Email input */}
              {!loginDisabled && tab === 'email' && emailEnabled && (
                <div>
                  <label className="text-[11px] font-medium text-[var(--login-text-muted)] mb-1 block">
                    {t('login.email')}
                  </label>
                  <input
                    type="email"
                    value={email}
                    disabled={sending || loading}
                    onChange={(e) => {
                      setUpdated(false)
                      setEmail(e.target.value)
                      setError('')
                    }}
                    className="login-input w-full"
                    placeholder={t('login.emailPlaceholder')}
                  />
                </div>
              )}

              {!loginDisabled && activeMethodEnabled && usePassword && (
                <label className="block text-[11px] font-medium text-[var(--login-text-muted)]">
                  {t('login.password')}
                  <input
                    className="login-input w-full mt-1"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setError('')
                    }}
                  />
                </label>
              )}
              {!loginDisabled && activeMethodEnabled && !usePassword && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--login-text-muted)]">
                      {t('login.verifyCode')}
                    </label>
                    <button
                      type="button"
                      onClick={sendCode}
                      disabled={sending || countdown > 0}
                      className={`text-xs font-medium transition-colors outline-none
                        ${
                          countdown > 0
                            ? 'text-[var(--login-text-muted)] cursor-not-allowed'
                            : 'text-[var(--login-primary)] hover:text-[var(--login-primary-hover)]'
                        }`}
                    >
                      {countdown > 0
                        ? t('login.getCodeAgain', { seconds: countdown })
                        : t('login.getCode')}
                    </button>
                  </div>
                  <div className="flex gap-[8px]">
                    {digits.map((d, i) => (
                      <input
                        key={i}
                        ref={(el) => {
                          digitRefs.current[i] = el
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={d}
                        autoComplete="one-time-code"
                        className="login-code-input"
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, '')
                          if (!val && !d) return
                          const next = [...digits]
                          next[i] = val.slice(-1)
                          setDigits(next)
                          if (val && i < 5) digitRefs.current[i + 1]?.focus()
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Backspace' && !digits[i] && i > 0) {
                            const next = [...digits]
                            next[i - 1] = ''
                            setDigits(next)
                            digitRefs.current[i - 1]?.focus()
                          }
                          if (e.key === 'ArrowLeft' && i > 0) digitRefs.current[i - 1]?.focus()
                          if (e.key === 'ArrowRight' && i < 5) digitRefs.current[i + 1]?.focus()
                        }}
                        onPaste={(e) => {
                          e.preventDefault()
                          const pasted = e.clipboardData
                            .getData('text')
                            .replace(/\D/g, '')
                            .slice(0, 6)
                          if (!pasted) return
                          const next = [...digits]
                          for (let j = 0; j < pasted.length && i + j < 6; j++) {
                            next[i + j] = pasted[j]
                          }
                          setDigits(next)
                          const focusIdx = Math.min(i + pasted.length, 5)
                          digitRefs.current[focusIdx]?.focus()
                        }}
                        onFocus={(e) => e.target.select()}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Error message */}
              {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}

              {/* Login button */}
              {!loginDisabled && (
                <button
                  type="submit"
                  disabled={loading || !activeMethodEnabled || (usePassword ? !password || !identityValue.trim() : code.length < 6 || !verifyToken)}
                  className="login-btn"
                >
                  {loading ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 size={16} className="animate-spin" />
                      {t('login.loggingIn')}
                    </span>
                  ) : (
                    t('login.login')
                  )}
                </button>
              )}

              {/* Footer */}
              {!loginDisabled && (
                <div className="text-center mt-[18px]">
                  {verification && (<>
                  <button
                    type="button"
                    disabled={loading || sending}
                    className="text-xs text-[var(--login-primary)] hover:underline"
                    onClick={() => {
                      setDigits(Array(6).fill(''))
                      setUpdated(false)
                      setUsePassword(!usePassword)
                      setPassword('')
                      setError('')
                    }}
                  >
                    {t(usePassword ? 'login.useCode' : 'login.usePassword')}
                  </button>
                  {usePassword && tab === 'email' && (
                    <button type="button" disabled={loading || sending}
                      className="ml-3 text-xs text-[var(--login-primary)] hover:underline"
                      onClick={() => {
                        setPassword('')
                        setVerifyToken('')
                        setDigits(Array(6).fill(''))
                        setError('')
                        setRecovering(true)
                      }}>{t('login.forgot')}</button>
                  )}
                  {!usePassword && <p className="text-[11px] text-[var(--login-text-muted)]">{t('login.autoCreate')}</p>}
                  </>)}
                  <ServiceNotices />
                </div>
              )}
            </form>
          </div>
          )}
        </div>
      </div>

      {showServiceConfig && <ServiceConfigDialog onClose={() => setShowServiceConfig(false)} />}
    </div>
  )
}
