/// <reference lib="es2022.intl" />
import { Children, cloneElement, isValidElement, type ReactNode } from 'react'
import index from '@/assets/emoji/index.tsv?raw'

const offsets = new Map<string, string>()
const possibleEmoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20e3]/u
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function imageFor(glyph: string) {
  if (!offsets.size) {
    for (const row of index.trimEnd().split('\n')) {
      const [value, start] = row.split('\t')
      offsets.set(value.replace(/\ufe0f/g, ''), start)
    }
  }
  const offset = offsets.get(glyph.replace(/\ufe0f/g, ''))
  return offset ? `./emoji/${offset}.png` : undefined
}

// emoji-picker-react passes hexadecimal code points, sometimes without variation selectors.
export function emojiURL(unified: string): string {
  const points = unified.split('-').map((part) => parseInt(part, 16))
  if (!points.length || points.some((point) => !Number.isInteger(point) || point < 0 || point > 0x10ffff)) {
    return ''
  }
  const glyph = String.fromCodePoint(...points)
  return imageFor(glyph) ?? ''
}

export function emojiText(value: string, editing = false): ReactNode {
  if (!value || !possibleEmoji.test(value)) return value
  const parts: ReactNode[] = []
  let cursor = 0
  for (const { segment, index: start } of segmenter.segment(value)) {
    if (!possibleEmoji.test(segment) || /^[©®™]$/u.test(segment)) continue
    const url = imageFor(segment)
    if (!url) continue
    if (cursor < start) parts.push(value.slice(cursor, start))
    // The real text remains selectable and accessible. While editing, keep native glyph advances.
    parts.push(
      <span
        key={start}
        data-emoji=""
        style={
          editing
            ? { position: 'relative' }
            : {
                display: 'inline-block',
                position: 'relative',
                width: '1.16em',
                height: '1.16em',
                verticalAlign: '-0.2em',
                lineHeight: 1,
                overflow: 'hidden'
              }
        }
      >
        <span style={{ opacity: 0 }}>{segment}</span>
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            pointerEvents: 'none',
            insetInline: 0,
            top: '50%',
            height: '1.16em',
            transform: 'translateY(-50%)',
            backgroundImage: `url("${url}")`,
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat'
          }}
        />
      </span>
    )
    cursor = start + segment.length
  }
  if (!cursor) return value
  if (cursor < value.length) parts.push(value.slice(cursor))
  return parts
}

export function emojiNodes(children: ReactNode): ReactNode {
  return Children.map(children, (node) => {
    if (typeof node === 'string') return emojiText(node)
    if (
      !isValidElement<{ children?: ReactNode; 'data-emoji'?: string }>(node) ||
      node.type === 'code' ||
      node.type === 'pre' ||
      'data-emoji' in node.props ||
      node.props.children == null
    ) return node
    return cloneElement(node, {}, emojiNodes(node.props.children))
  })
}
