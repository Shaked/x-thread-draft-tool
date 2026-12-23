import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lazy, Suspense, useEffect } from 'react'
import { readFileSync } from 'node:fs'
import { cleanup, render, screen } from '@testing-library/react'
import RootBoundary from '../../src/ui/RootBoundary.jsx'
import LoadBoundary from '../../src/ui/LoadBoundary.jsx'

// A value of the wrong type from the server: React cannot draw an object as a child (#31 in production).
const BadTitle = () => <h1>{{ not: 'text' }}</h1>

describe('RootBoundary', () => {
  // xtRecover is in index.html: it loads the page again. `true`: the app was running and stopped.
  const recover = vi.fn()
  const report = vi.fn()
  beforeEach(() => {
    recover.mockClear()
    report.mockClear()
    window.reportError = report
    window.xtRecover = recover
  })
  afterEach(() => {
    cleanup()
    delete window.xtRecover
    delete window.reportError
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('loads the page again when a render error reaches it, with no notice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <RootBoundary>
        <BadTitle />
      </RootBoundary>
    )
    await vi.waitFor(() => expect(recover).toHaveBeenCalledExactlyOnceWith(true))
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not report the error again when the page keeps stopping', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sessionStorage.setItem('xt-start-tries', '3')
    render(
      <RootBoundary>
        <BadTitle />
      </RootBoundary>
    )
    await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce())
    expect(report).not.toHaveBeenCalled()
  })

  it('loads the page again for an error in an effect too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Effect = () => {
      useEffect(() => {
        throw new Error('effect failed')
      }, [])
      return null
    }
    render(
      <RootBoundary>
        <Effect />
      </RootBoundary>
    )
    await vi.waitFor(() => expect(recover).toHaveBeenCalledExactlyOnceWith(true))
  })

  // A lazy part's bug (not a failed load) is passed on by LoadBoundary; this boundary is what then catches it.
  it('catches a non-load error that LoadBoundary passes on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = lazy(() => Promise.resolve({ default: BadTitle }))
    render(
      <RootBoundary>
        <LoadBoundary>
          <Suspense fallback={<p>Loading</p>}>
            <Broken />
          </Suspense>
        </LoadBoundary>
      </RootBoundary>
    )
    await vi.waitFor(() => expect(recover).toHaveBeenCalledExactlyOnceWith(true))
  })

  it('renders its children when nothing fails', async () => {
    render(
      <RootBoundary>
        <p>Working app</p>
      </RootBoundary>
    )
    expect(await screen.findByText('Working app')).toBeInTheDocument()
    expect(recover).not.toHaveBeenCalled()
  })

  // The page must never ask the person to reload it (tests/e2e/load-failure.spec.ts runs the script itself).
  it('index.html has xtRecover and no Reload notice', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain('window.xtRecover = function')
    expect(html).not.toMatch(/could not load|<button/)
  })
})
