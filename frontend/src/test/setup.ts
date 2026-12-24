import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: key => entries.get(key) ?? null,
    key: index => [...entries.keys()][index] ?? null,
    removeItem: key => entries.delete(key),
    setItem: (key, value) => entries.set(key, String(value)),
  }
}

vi.stubGlobal('localStorage', createMemoryStorage())

afterEach(() => {
  cleanup()
  localStorage.clear()
})

vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
vi.stubGlobal('cancelAnimationFrame', vi.fn())
