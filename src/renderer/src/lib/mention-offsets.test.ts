import { expect, it } from 'vitest'
import { moveMentions } from './mention-offsets'
it('moves intact UTF-16 spans without matching another identical nickname', () => {
  const items = [
    { label: '@Alex', userId: 7, offset: 0 },
    { label: '@Alex', userId: 9, offset: 6 }
  ]
  expect(moveMentions(items, '@Alex @Alex', '🙂 @Alex @Alex').map((m) => m.offset)).toEqual([3, 9])
  expect(moveMentions(items, '@Alex @Alex', '@A @Alex')).toEqual([{ ...items[1], offset: 3 }])
  expect(moveMentions(items, '@Alex @Alex', '@Alex @Ali')).toEqual([items[0]])
})
