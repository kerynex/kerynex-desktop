import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { create, toBinary } from '@bufbuild/protobuf'
import { MessageBodySchema, MessageType, CardContentSchema } from '@gen/shared/v1/message_pb'
import type { MessageItem } from '@/lib/stores/message-store'

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockParse = vi.fn()
const mockRender = vi.fn()
let capturedOnExecuteAction: ((action: unknown) => void) | null = null

vi.mock('adaptivecards', () => {
  class MockAdaptiveCard {
    onExecuteAction: ((action: unknown) => void) | null = null
    parse(payload: unknown) {
      mockParse(payload)
    }
    render() {
      capturedOnExecuteAction = this.onExecuteAction
      return mockRender()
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

const mockHandleSubmit = vi.fn()
vi.mock('@/hooks/useCardAction', () => ({
  useCardAction: () => ({
    handleSubmit: mockHandleSubmit,
    isSubmitting: false
  })
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

// Must import after mocks
import CardBubble from '@/components/CardBubble'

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

// ─── CardBubble Component Tests ─────────────────────────────

describe('CardBubble component', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capturedOnExecuteAction = null
    // Default: render returns a valid DOM element
    mockRender.mockImplementation(() => {
      const el = document.createElement('div')
      el.textContent = 'rendered-card'
      return el
    })
  })

  it('renders a valid Adaptive Card JSON using the SDK', () => {
    const validJson = JSON.stringify({ type: 'AdaptiveCard', body: [] })
    const msg = makeMsg({ body: buildCardBody(validJson, 'fallback text') })

    render(<CardBubble msg={msg} isSelf={false} />)

    expect(mockParse).toHaveBeenCalledWith({ type: 'AdaptiveCard', body: [] })
    expect(mockRender).toHaveBeenCalled()
  })

  it('shows fallbackText when cardJson is invalid JSON', () => {
    const msg = makeMsg({ body: buildCardBody('not-valid-json', 'My Fallback') })

    render(<CardBubble msg={msg} isSelf={false} />)

    expect(screen.getByText('My Fallback')).toBeInTheDocument()
  })

  it('shows "[卡片消息]" when cardJson is invalid and fallbackText is empty', () => {
    const msg = makeMsg({ body: buildCardBody('bad-json', '') })

    render(<CardBubble msg={msg} isSelf={false} />)

    expect(screen.getByText('[卡片消息]')).toBeInTheDocument()
  })

  it('shows fallbackText when body is null', () => {
    const msg = makeMsg({ body: null })

    render(<CardBubble msg={msg} isSelf={false} />)

    // When body is null, getCardContent returns null, so fallback is shown
    expect(screen.getByText('[卡片消息]')).toBeInTheDocument()
  })

  it('registers onExecuteAction callback', () => {
    const validJson = JSON.stringify({ type: 'AdaptiveCard', body: [] })
    const msg = makeMsg({ body: buildCardBody(validJson, 'fb') })

    render(<CardBubble msg={msg} isSelf={false} />)

    // The onExecuteAction should have been captured during render
    expect(capturedOnExecuteAction).toBeInstanceOf(Function)
  })

  it('re-renders when msg.body changes (edit scenario)', () => {
    const json1 = JSON.stringify({ type: 'AdaptiveCard', body: [{ type: 'TextBlock', text: 'v1' }] })
    const json2 = JSON.stringify({ type: 'AdaptiveCard', body: [{ type: 'TextBlock', text: 'v2' }] })

    const msg1 = makeMsg({ body: buildCardBody(json1, 'fb1') })
    const { rerender } = render(<CardBubble msg={msg1} isSelf={false} />)

    expect(mockParse).toHaveBeenCalledTimes(1)

    const msg2 = makeMsg({ body: buildCardBody(json2, 'fb2'), edited: 1 })
    rerender(<CardBubble msg={msg2} isSelf={false} />)

    expect(mockParse).toHaveBeenCalledTimes(2)
    expect(mockParse).toHaveBeenLastCalledWith({
      type: 'AdaptiveCard',
      body: [{ type: 'TextBlock', text: 'v2' }]
    })
  })

  it('shows fallback when SDK render() returns null', () => {
    mockRender.mockReturnValue(null)
    const validJson = JSON.stringify({ type: 'AdaptiveCard', body: [] })
    const msg = makeMsg({ body: buildCardBody(validJson, 'SDK returned null') })

    render(<CardBubble msg={msg} isSelf={false} />)

    expect(screen.getByText('SDK returned null')).toBeInTheDocument()
  })

  it('shows fallback when SDK parse() throws', () => {
    mockParse.mockImplementation(() => {
      throw new Error('parse error')
    })
    const validJson = JSON.stringify({ type: 'AdaptiveCard', body: [] })
    const msg = makeMsg({ body: buildCardBody(validJson, 'Parse failed fallback') })

    render(<CardBubble msg={msg} isSelf={false} />)

    expect(screen.getByText('Parse failed fallback')).toBeInTheDocument()
  })

  it('applies self bubble styling when isSelf=true', () => {
    const msg = makeMsg({ body: null })

    const { container } = render(<CardBubble msg={msg} isSelf={true} />)

    const bubble = container.firstElementChild as HTMLElement
    expect(bubble.className).toContain('rounded-tr-sm')
  })

  it('applies other bubble styling when isSelf=false', () => {
    const msg = makeMsg({ body: null })

    const { container } = render(<CardBubble msg={msg} isSelf={false} />)

    const bubble = container.firstElementChild as HTMLElement
    expect(bubble.className).toContain('rounded-tl-sm')
  })
})
