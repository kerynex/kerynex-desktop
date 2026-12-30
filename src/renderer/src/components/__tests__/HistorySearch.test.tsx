import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { HistorySearch } from '../HistorySearch'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/stores/user-store', () => ({
  useUserStore: () => () => ({ nickname: 'Alice' })
}))

afterEach(() => vi.unstubAllGlobals())

it('hides stale messages while a new query is pending and reports a failed search', async () => {
  const searchText = vi
    .fn()
    .mockResolvedValueOnce([
      { message_id: '1', sender_id: 1, content: 'first match', created_at: 1 }
    ])
    .mockRejectedValueOnce(new Error('unavailable'))
  vi.stubGlobal('api', { db: { messages: { searchText } } })
  render(<HistorySearch conversationId="10" messages={[]} onClose={vi.fn()} onLocate={vi.fn()} />)
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'first' } })
  await screen.findByText('first match')
  fireEvent.change(input, { target: { value: 'second' } })
  expect(screen.queryByText('first match')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('searching')
  await screen.findByText('search_failed')
})
