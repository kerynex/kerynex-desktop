import { useState, useCallback } from 'react'
import { messageClient } from '@/lib/network/rpc-client'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'
import { t as translate } from '@/lib/i18n'

const MAX_ACTION_DATA_BYTES = 4096

interface UseCardActionReturn {
  handleSubmit: (
    conversationId: string,
    messageId: string,
    actionData: Record<string, unknown>,
    verb: string
  ) => Promise<void>
  isSubmitting: boolean
}

export function useCardAction(): UseCardActionReturn {
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = useCallback(
    async (
      conversationId: string,
      messageId: string,
      actionData: Record<string, unknown>,
      verb: string
    ) => {
      if (isSubmitting) return

      const serialized = JSON.stringify(actionData)

      // Size validation: UTF-8 encoded ≤ 4KB
      if (new TextEncoder().encode(serialized).length > MAX_ACTION_DATA_BYTES) {
        toast.error(translate('submitted_data_is_too_large'))
        return
      }

      setIsSubmitting(true)
      try {
        await messageClient.submitCardAction({
          conversationId: BigInt(conversationId),
          messageId: BigInt(messageId),
          actionData: serialized,
          verb
        })
      } catch (err) {
        logger.error('useCardAction', 'submitCardAction failed', err)
        toast.error(translate('failed_to_submit_action'))
      } finally {
        setIsSubmitting(false)
      }
    },
    [isSubmitting]
  )

  return { handleSubmit, isSubmitting }
}
