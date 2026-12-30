/// <reference types="vitest/jsdom" />
import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// Node may expose an unavailable storage getter ahead of the jsdom window.
if (typeof jsdom !== 'undefined') {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  vi.stubGlobal('sessionStorage', jsdom.window.sessionStorage)
}
