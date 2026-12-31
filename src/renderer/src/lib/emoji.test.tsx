import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { emojiNodes, emojiText, emojiURL } from './emoji'

describe('local emoji artwork', () => {
  it('matches picker URLs to complete message graphemes', () => {
    const value = 'a❤️‍🔥🇨🇳👍🏽1️⃣b'
    const { container } = render(<p>{emojiText(value)}</p>)
    expect(container.textContent).toBe(value)
    const items = container.querySelectorAll('[data-emoji]')
    expect(Array.from(items, (node) => node.textContent)).toEqual(['❤️‍🔥', '🇨🇳', '👍🏽', '1️⃣'])
    const fire = emojiURL('2764-fe0f-200d-1f525')
    expect(fire).toMatch(/^\.\/emoji\/\d+\.png$/)
    expect(emojiURL('2764-200d-1f525')).toBe(fire)
    expect(items[0].innerHTML).toContain(fire)
  })

  it('preserves text, code, unknown joins and link targets', () => {
    const content = (
      <>
        <a href="#target">😀</a>
        <code>😀</code>
        © ® ™ ❤︎ 👋‍🥝
      </>
    )
    const { container } = render(<div>{emojiNodes(content)}</div>)
    expect(container.querySelectorAll('[data-emoji]')).toHaveLength(1)
    expect(container.querySelector('a')?.getAttribute('href')).toBe('#target')
    expect(container.querySelector('code')?.textContent).toBe('😀')
    expect(emojiText('plain input', true)).toBe('plain input')
  })
})
