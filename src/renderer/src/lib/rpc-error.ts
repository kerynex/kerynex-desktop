import { ConnectError } from '@connectrpc/connect'
import { toast } from 'sonner'
import { ErrorDetailSchema } from '@gen/shared/v1/error_codes_pb'
import { t } from '@/lib/i18n'
import type { I18nKey } from '@shared/i18n'

const CODE_NAMES: Record<number, I18nKey> = {
  1: 'errors.canceled',
  3: 'errors.invalidArgument',
  4: 'errors.deadlineExceeded',
  5: 'errors.notFound',
  6: 'errors.alreadyExists',
  7: 'errors.permissionDenied',
  8: 'errors.resourceExhausted',
  9: 'errors.failedPrecondition',
  13: 'errors.internal',
  14: 'errors.unavailable',
  16: 'errors.unauthenticated'
}

function extractMessage(err: unknown, fallback?: string): string {
  if (err instanceof ConnectError) {
    const detail = err.findDetails(ErrorDetailSchema)[0]
    if (detail?.errorName) return detail.errorName
    if (err.rawMessage) return err.rawMessage
    const codeName = CODE_NAMES[err.code]
    return codeName ? t(codeName) : fallback ?? t('errors.requestFailed')
  }
  if (err instanceof Error && err.message) return err.message
  return fallback ?? t('errors.requestFailed')
}

export function toastRpcError(err: unknown, fallback?: string): void {
  toast.error(extractMessage(err, fallback))
}
