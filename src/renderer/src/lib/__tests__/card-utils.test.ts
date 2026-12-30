import { describe, it, expect } from 'vitest'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType, CardContentSchema } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'
import { getCardContent } from '@/lib/card-utils'
import fc from 'fast-check'

// Helper: build a valid card MessageBody binary as number[]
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

// Helper: build a minimal MessageItem
function makeMsg(overrides: Partial<Omit<MessageItem, 'body'> & { body: unknown }> = {}): MessageItem {
  return {
    conversation_id: 1,
    message_id: 1,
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
  } as MessageItem
}

// ─── Unit Tests ───────────────────────────────────────────────

describe('getCardContent', () => {
  it('extracts CardContent from a valid msg_type=7 message', () => {
    const cardJson = '{"type":"AdaptiveCard","body":[]}'
    const fallbackText = 'fallback'
    const msg = makeMsg({ body: buildCardBody(cardJson, fallbackText) })

    const result = getCardContent(msg)

    expect(result).not.toBeNull()
    expect(result!.cardJson).toBe(cardJson)
    expect(result!.fallbackText).toBe(fallbackText)
  })

  it('returns null when msg_type is not 7', () => {
    const msg = makeMsg({
      msg_type: 1,
      body: buildCardBody('{}', 'text')
    })

    expect(getCardContent(msg)).toBeNull()
  })

  it('returns null when body is null', () => {
    const msg = makeMsg({ body: null })
    expect(getCardContent(msg)).toBeNull()
  })

  it('returns null when body is undefined/falsy', () => {
    const msg = makeMsg({ body: undefined as unknown })
    expect(getCardContent(msg)).toBeNull()
  })

  it('returns null when body contains invalid bytes (deserialization failure)', () => {
    const msg = makeMsg({ body: [255, 0, 1, 2, 3, 99, 200] })
    expect(getCardContent(msg)).toBeNull()
  })

  it('does not throw on deserialization failure', () => {
    const msg = makeMsg({ body: [255, 254, 253] })
    expect(() => getCardContent(msg)).not.toThrow()
  })

  it('returns null when body is a valid MessageBody but not card type', () => {
    const textBody = create(MessageBodySchema, {
      type: MessageType.TEXT,
      content: {
        case: 'text',
        value: { text: 'hello', entities: [], $typeName: 'shared.v1.TextContent' } as never
      }
    })
    const msg = makeMsg({
      msg_type: 7,
      body: Array.from(toBinary(MessageBodySchema, textBody))
    })

    expect(getCardContent(msg)).toBeNull()
  })
})

// ─── Property Tests ──────────────────────────────────────────

describe('getCardContent property tests', () => {
  /**
   * Extraction correctness
   *
   * For any MessageItem with msg_type=7 and a valid serialized CardContent body,
   * getCardContent returns the original cardJson and fallbackText.
   * For msg_type !== 7, null body, or corrupted body, it returns null without throwing.
   */
  it('correctly extracts CardContent from valid card messages', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 500 }),
        fc.string({ maxLength: 500 }),
        (cardJson, fallbackText) => {
          const msg = makeMsg({ body: buildCardBody(cardJson, fallbackText) })
          const result = getCardContent(msg)

          expect(result).not.toBeNull()
          expect(result!.cardJson).toBe(cardJson)
          expect(result!.fallbackText).toBe(fallbackText)
        }
      ),
      { numRuns: 100 }
    )
  })

  it('returns null for non-card msg_type', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }).filter((t) => t !== 7),
        (msgType) => {
          const msg = makeMsg({
            msg_type: msgType,
            body: buildCardBody('{}', 'fb')
          })
          expect(getCardContent(msg)).toBeNull()
        }
      ),
      { numRuns: 50 }
    )
  })

  it('returns null and never throws for arbitrary byte arrays as body', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 0, maxLength: 200 }),
        (randomBytes) => {
          const msg = makeMsg({ body: randomBytes })
          // Should never throw
          const result = getCardContent(msg)
          // Result is either null or a valid CardContent
          if (result !== null) {
            expect(typeof result.cardJson).toBe('string')
            expect(typeof result.fallbackText).toBe('string')
          }
        }
      ),
      { numRuns: 100 }
    )
  })

  /**
   * Persistence round-trip consistency
   *
   * For any valid CardContent, serializing to MessageBody bytes and then
   * deserializing via getCardContent yields the same cardJson and fallbackText.
   */
  it('round-trip serialization preserves cardJson and fallbackText', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 1000 }),
        fc.string({ maxLength: 500 }),
        (cardJson, fallbackText) => {
          // Serialize
          const bodyBytes = buildCardBody(cardJson, fallbackText)

          // Deserialize via getCardContent
          const msg = makeMsg({ body: bodyBytes })
          const result = getCardContent(msg)

          expect(result).not.toBeNull()
          expect(result!.cardJson).toBe(cardJson)
          expect(result!.fallbackText).toBe(fallbackText)
        }
      ),
      { numRuns: 100 }
    )
  })
})
