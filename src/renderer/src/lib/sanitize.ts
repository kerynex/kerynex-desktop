/** Block dangerous URL protocols in Markdown links/images */
export function safeUrlTransform(url: string): string {
  const trimmed = url.trim()
  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html')
  ) {
    return ''
  }
  return trimmed
}

/** Known Adaptive Card JSON property names that carry URLs. */
const urlFields = new Set(['url', 'imageUrl', 'iconUrl', 'backgroundImageUrl', 'poster'])

/**
 * Sanitize an Adaptive Card JSON payload before rendering.
 * Recursively walks the object and neutralizes dangerous URL protocols
 * (javascript:, vbscript:, data:text/html) in known URL fields.
 *
 * This is safer than post-render DOM sanitization because it does not
 * destroy event listeners attached by the Adaptive Cards SDK.
 */
export function sanitizeCardPayload(card: unknown): unknown {
  if (typeof card === 'string') return safeUrlTransform(card)
  if (card == null || typeof card !== 'object') return card

  if (Array.isArray(card)) {
    return card.map(sanitizeCardPayload)
  }

  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(card as Record<string, unknown>)) {
    if (urlFields.has(key) && typeof value === 'string') {
      out[key] = safeUrlTransform(value)
    } else {
      out[key] = sanitizeCardPayload(value)
    }
  }
  return out
}
