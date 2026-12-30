import { useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { getApiBaseUrl } from '@/lib/network/rpc-client'
import { FALLBACK_API_BASE_URL } from '@shared/service-config'

export default function ServiceNotices() {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [privacy, setPrivacy] = useState(false)
  const open = (showPrivacy: boolean) => {
    setPrivacy(showPrivacy)
    dialog.current?.showModal()
  }
  return (
    <div className="text-xs mt-3 text-center">
      <button type="button" className="hover:underline" onClick={() => open(false)}>
        {t('login.userAgreement')}
      </button>
      <span className="mx-2" aria-hidden="true">·</span>
      <button type="button" className="hover:underline" onClick={() => open(true)}>
        {t('login.privacyPolicy')}
      </button>
      <dialog ref={dialog} aria-labelledby="service-notice-heading" className="m-auto w-[420px] max-w-[90vw] max-h-[80vh] rounded-xl bg-[var(--background)] text-[var(--foreground)] text-left p-6 shadow-xl backdrop:bg-black/40">
        <h2 className="font-semibold text-base" id="service-notice-heading">
          {t(privacy ? 'login.privacyPolicy' : 'login.userAgreement')}
        </h2>
        <p className="my-3 break-all text-xs">{getApiBaseUrl() || FALLBACK_API_BASE_URL}</p>
        <p className="text-sm leading-relaxed">{t(privacy ? 'notice.privacy' : 'notice.use')}</p>
        <p className="mt-3 text-sm leading-relaxed">{t('notice.policy')}</p>
        <button type="button" className="block mt-5 ml-auto px-4 py-2 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]" onClick={() => dialog.current?.close()}>
          {t('notice.close')}
        </button>
      </dialog>
    </div>
  )
}
