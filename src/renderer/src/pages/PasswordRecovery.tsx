import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import {
  finishRecovery,
  requestRecovery,
  validNewPassword,
  verifyRecovery
} from '@/lib/network/recovery'

type Props = { email: string; onClose: (email: string, updated: boolean) => void }

export default function PasswordRecovery({ email, onClose }: Props) {
  const { t } = useI18n()
  const [address, setAddress] = useState(email)
  const [verifyToken, setVerifyToken] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  useEffect(() => {
    if (!cooldown) return
    const id = setTimeout(() => setCooldown(cooldown - 1), 1000)
    return () => clearTimeout(id)
  }, [cooldown])

  const ready = resetToken
    ? validNewPassword(password) && password === repeat
    : verifyToken
      ? code.length === 6
      : !!address.trim()

  async function submit(resend = false) {
    if (busy || (resend ? cooldown > 0 : !ready)) return
    setBusy(true)
    setError('')
    try {
      if (resetToken) {
        await finishRecovery(resetToken, password)
        onClose(address.trim(), true)
      } else if (verifyToken && !resend) {
        setResetToken(await verifyRecovery(verifyToken, code))
        setVerifyToken('')
        setCooldown(0)
        setCode('')
      } else {
        setVerifyToken(await requestRecovery(address))
        setCode('')
        setCooldown(60)
      }
    } catch {
      setError(
        t(
          resetToken
            ? 'login.resetFailed'
            : verifyToken && !resend
              ? 'login.invalidCode'
              : 'login.sendCodeFailed'
        )
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="login-card space-y-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h2 className="font-semibold text-[var(--login-text)]">{t('login.recover')}</h2>
      <input
        type="email"
        className="login-input w-full"
        aria-label={t('login.email')}
        autoComplete="email"
        placeholder={t('login.emailPlaceholder')}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        disabled={busy || !!verifyToken || !!resetToken}
        required
      />
      {resetToken ? (
        <>
          <p className="text-xs text-[var(--login-text-muted)]">{t('login.policy')}</p>
          <input
            disabled={busy}
            type="password"
            className="login-input w-full"
            autoComplete="new-password"
            aria-label={t('login.newPassword')}
            placeholder={t('login.newPassword')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <input
            disabled={busy}
            type="password"
            className="login-input w-full"
            autoComplete="new-password"
            aria-label={t('login.repeat')}
            placeholder={t('login.repeat')}
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
          />
          {repeat && repeat !== password && (
            <p className="text-xs text-red-500">{t('login.mismatch')}</p>
          )}
        </>
      ) : verifyToken ? (
        <>
          <input
            disabled={busy}
            className="login-input w-full"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={t('login.verifyCode')}
            placeholder={t('login.verifyCode')}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <button
            type="button"
            className="text-xs text-[var(--login-primary)]"
            disabled={busy || cooldown > 0}
            onClick={() => void submit(true)}
          >
            {cooldown ? t('login.getCodeAgain', { seconds: cooldown }) : t('login.getCode')}
          </button>
        </>
      ) : null}
      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
      <button type="submit" className="login-btn" disabled={!ready || busy}>
        {t(resetToken ? 'login.savePassword' : verifyToken ? 'login.checkCode' : 'login.getCode')}
      </button>
      <button
        className="w-full text-xs text-[var(--login-primary)]"
        disabled={busy}
        type="button"
        onClick={() => onClose(address.trim(), false)}
      >
        {t('login.backLogin')}
      </button>
    </form>
  )
}
