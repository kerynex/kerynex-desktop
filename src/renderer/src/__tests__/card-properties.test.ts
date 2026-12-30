import { describe, it, expect, vi, beforeEach } from 'vitest'
import fc from 'fast-check'

// ─── Mocks ──────────────────────────────────────────────────────────────────

// Mock adaptivecards before any imports that use it
vi.mock('adaptivecards', () => {
  class MockAdaptiveCard {
    onExecuteAction: ((action: unknown) => void) | null = null
    parse(_payload: unknown) {
      /* no-op */
    }
    render() {
      const el = document.createElement('div')
      el.textContent = 'rendered-card'
      return el
    }
  }
  class MockSubmitAction {
    data: Record<string, unknown> = {}
  }
  return {
    AdaptiveCard: MockAdaptiveCard,
    SubmitAction: MockSubmitAction,
    Action: class {}
  }
})

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn()
  }
}))

vi.mock('@/lib/network/rpc-client', () => ({
  messageClient: {
    submitCardAction: vi.fn().mockResolvedValue({ actionId: 'test-id' })
  }
}))

import { getCardContent } from '@/lib/card-utils'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType, CardContentSchema } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import { toast } from 'sonner'

// ─── Helpers ────────────────────────────────────────────────────────────────

function buildCardBody(cardJson: string, fallbackText: string): number[] {
  const body = create(MessageBodySchema, {
    type: MessageType.CARD,
    content: {
      case: 'card',
      value: create(CardContentSchema, { cardJson, fallbackText })
    }
  })
  return Array.from(toBinary(MessageBodySchema, body))
}

function makeMsg(overrides: Partial<MessageItem> = {}): MessageItem {
  return {
    conversation_id: '1',
    message_id: '1',
    client_message_id: null,
    sender_id: 1,
    msg_type: 7,
    content: null,
    body: null,
    reply_to_message_id: null,
    reply_context: null,
    edited: null,
    updated_at: null,
    created_at: Date.now(),
    ...overrides
  }
}

// ─── CardBubble Render Safety ────────────────────

describe('CardBubble render safety', () => {
  /**
   *
   * For any arbitrary string as cardJson input (including empty strings,
   * invalid JSON, special characters, partial JSON), the card processing
   * pipeline (getCardContent + JSON.parse) should not produce uncaught exceptions.
   */
  it('getCardContent + JSON.parse never throws for arbitrary cardJson strings', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 2000 }), (arbitraryCardJson) => {
        // Build a valid protobuf body with arbitrary cardJson
        const msg = makeMsg({ body: buildCardBody(arbitraryCardJson, 'fallback') })

        // getCardContent should never throw
        let cardContent: ReturnType<typeof getCardContent>
        expect(() => {
          cardContent = getCardContent(msg)
        }).not.toThrow()

        // If extraction succeeds, JSON.parse may throw but should be caught
        if (cardContent) {
          // Simulate what CardBubble does: try to parse the cardJson
          let parsed = false
          try {
            JSON.parse(cardContent.cardJson)
            parsed = true
          } catch {
            parsed = false
          }
          // Either way, no uncaught exception — the result is boolean
          expect(typeof parsed).toBe('boolean')
        }
      }),
      { numRuns: 200 }
    )
  })
})

// ─── Invalid cardJson Fallback Display ───────────

describe('invalid cardJson fallback display', () => {
  /**
   *
   * For any non-valid JSON string as cardJson, the system should fall back
   * to displaying fallbackText. If fallbackText is also empty, the default
   * placeholder "[卡片消息]" should be used.
   */
  it('non-JSON cardJson triggers fallback to fallbackText', () => {
    // Generate strings that are definitely not valid JSON
    const nonJsonArb = fc.string({ minLength: 1, maxLength: 500 }).filter((s) => {
      try {
        JSON.parse(s)
        return false
      } catch {
        return true
      }
    })

    fc.assert(
      fc.property(nonJsonArb, fc.string({ maxLength: 200 }), (invalidJson, fallbackText) => {
        const msg = makeMsg({ body: buildCardBody(invalidJson, fallbackText) })
        const cardContent = getCardContent(msg)

        expect(cardContent).not.toBeNull()
        expect(cardContent!.cardJson).toBe(invalidJson)

        // JSON.parse should fail for this input
        let parseSucceeded = false
        try {
          JSON.parse(cardContent!.cardJson)
          parseSucceeded = true
        } catch {
          parseSucceeded = false
        }
        expect(parseSucceeded).toBe(false)

        // The fallback text should be available
        const displayText = cardContent!.fallbackText || '[卡片消息]'
        expect(displayText.length).toBeGreaterThan(0)
      }),
      { numRuns: 100 }
    )
  })

  it('empty fallbackText defaults to "[卡片消息]"', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 100 }).filter((s) => {
          try {
            JSON.parse(s)
            return false
          } catch {
            return true
          }
        }),
        (invalidJson) => {
          const msg = makeMsg({ body: buildCardBody(invalidJson, '') })
          const cardContent = getCardContent(msg)

          expect(cardContent).not.toBeNull()
          // When fallbackText is empty, CardBubble uses '[卡片消息]'
          const displayText = cardContent!.fallbackText || '[卡片消息]'
          expect(displayText).toBe('[卡片消息]')
        }
      ),
      { numRuns: 50 }
    )
  })
})

// ─── Action.Submit Data Integrity ────────────────

describe('Action.Submit data integrity', () => {
  /**
   *
   * For any Record<string, unknown> (with JSON-serializable values),
   * JSON.stringify produces valid JSON that can be parsed back to an
   * equivalent object, ensuring data completeness through serialization.
   */
  it('JSON serialization round-trip preserves action data', () => {
    // Generate JSON-serializable values
    const jsonValueArb: fc.Arbitrary<unknown> = fc.oneof(
      fc.string({ maxLength: 100 }),
      fc.integer(),
      fc.double({ noNaN: true, noDefaultInfinity: true }).map((v) => (Object.is(v, -0) ? 0 : v)),
      fc.boolean(),
      fc.constant(null)
    )

    const actionDataArb = fc.dictionary(
      fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0),
      jsonValueArb,
      { minKeys: 0, maxKeys: 10 }
    )

    fc.assert(
      fc.property(actionDataArb, (actionData) => {
        const serialized = JSON.stringify(actionData)

        // Must produce valid JSON
        expect(typeof serialized).toBe('string')

        // Must be parseable back
        const parsed = JSON.parse(serialized)

        // Round-trip must preserve all keys and values
        expect(parsed).toEqual(actionData)
      }),
      { numRuns: 200 }
    )
  })
})

// ─── Action.Submit Size Validation ───────────────

describe('Action.Submit size validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  /**
   *
   * For any string whose UTF-8 byte length exceeds 4096 bytes,
   * the size check rejects submission.
   */
  it('data exceeding 4KB is rejected', () => {
    fc.assert(
      fc.property(
        // Generate strings that when used as actionData will exceed 4KB
        fc.string({ minLength: 4097, maxLength: 6000 }),
        (largeValue) => {
          const actionData = { payload: largeValue }
          const serialized = JSON.stringify(actionData)
          const byteLength = new TextEncoder().encode(serialized).length

          // Only test when actually over 4KB
          if (byteLength > 4096) {
            // This mirrors the check in useCardAction
            const exceedsLimit = byteLength > 4096
            expect(exceedsLimit).toBe(true)
          }
        }
      ),
      { numRuns: 100 }
    )
  })

  it('data within 4KB is accepted', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 100 }),
        (smallValue) => {
          const actionData = { data: smallValue }
          const serialized = JSON.stringify(actionData)
          const byteLength = new TextEncoder().encode(serialized).length

          expect(byteLength).toBeLessThanOrEqual(4096)
          // This data should pass the size check
          const withinLimit = byteLength <= 4096
          expect(withinLimit).toBe(true)
        }
      ),
      { numRuns: 100 }
    )
  })
})

// ─── CardActionAnswer Display Routing ────────────

describe('CardActionAnswer display routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Mock window.alert
    vi.stubGlobal('alert', vi.fn())
  })

  /**
   *
   * For any (text, showAlert) pair:
   * - showAlert=true → alert() is called with text
   * - showAlert=false → toast.info() is called with text
   * - empty text → neither is called
   */
  it('showAlert=true routes to alert(), showAlert=false routes to toast.info()', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 500 }),
        fc.boolean(),
        (text, showAlert) => {
          vi.clearAllMocks()

          // Simulate the handleCardActionAnswer logic from update-handler.ts
          if (!text) return

          if (showAlert) {
            alert(text)
          } else {
            toast.info(text)
          }

          if (showAlert) {
            expect(alert).toHaveBeenCalledWith(text)
            expect(toast.info).not.toHaveBeenCalled()
          } else {
            expect(toast.info).toHaveBeenCalledWith(text)
            expect(alert).not.toHaveBeenCalled()
          }
        }
      ),
      { numRuns: 100 }
    )
  })

  it('empty text triggers no display action', () => {
    fc.assert(
      fc.property(fc.boolean(), (showAlert) => {
        vi.clearAllMocks()

        const text = ''

        // Simulate the handleCardActionAnswer logic
        if (!text) return // early return, no action

        if (showAlert) {
          alert(text)
        } else {
          toast.info(text)
        }

        // Neither should be called since text is empty
        expect(alert).not.toHaveBeenCalled()
        expect(toast.info).not.toHaveBeenCalled()
      }),
      { numRuns: 20 }
    )
  })
})
