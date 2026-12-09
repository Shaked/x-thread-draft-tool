import { describe, expect, it, vi } from 'vitest'
import { registerServiceWorker } from '../../src/utils/registerServiceWorker'

describe('registerServiceWorker', () => {
  it('passes a no-op onNeedReload, so an open tab never reloads by itself', () => {
    const reload = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } })
    try {
      const registerSW = vi.fn()
      registerServiceWorker(registerSW)
      const options = registerSW.mock.calls[0][0]
      expect(options.immediate).toBe(true)
      expect(typeof options.onNeedReload).toBe('function')
      options.onNeedReload()
      expect(reload).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })
})
