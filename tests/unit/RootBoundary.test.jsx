import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazy, Suspense, useEffect } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RootBoundary from '../../src/ui/RootBoundary.jsx'
import LoadBoundary, { ReloadNotice } from '../../src/ui/LoadBoundary.jsx'
import Page from '../../src/ui/Page'

const NOTICE = 'This part of the app could not load. A new version may be out: reload to get it.'

// A value of the wrong type from the server: React cannot draw an object as a child (#31 in production).
const BadTitle = () => <h1>{{ not: 'text' }}</h1>

describe('RootBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows the Reload notice when a render error reaches it, not an empty page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <RootBoundary>
        <BadTitle />
      </RootBoundary>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTICE)
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(document.querySelector('.app')).not.toBeNull()
  })

  it('shows the Reload notice for an error in an effect too, and Reload reloads the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload })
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
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Reload' }))
    // reloadToNewest: no service worker in jsdom, so it reloads at once (after its await).
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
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
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTICE)
  })

  it('renders its children when nothing fails', async () => {
    render(
      <RootBoundary>
        <p>Working app</p>
      </RootBoundary>
    )
    expect(await screen.findByText('Working app')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // index.html holds a static copy of the notice for a main script that never starts; the two must not drift apart.
  it('keeps the notice in index.html the same as the one RootBoundary renders', () => {
    const html = readFileSync(path.resolve('index.html'), 'utf8')
    const literal = html.match(/var notice = ([\s\S]*?);\n\s*function reloadToNewest/)?.[1]
    expect(literal).toBeTruthy()
    // The literal is only quoted strings joined with +.
    const staticNotice = new Function(`return ${literal}`)()
    const normalize = (markup) => {
      const box = document.createElement('div')
      box.innerHTML = markup
      // Only in the static copy: the id its script uses to find the button, and the svg attributes that keep the icon an
      // outline when the stylesheet is missing (the .ui-icon rule gives the same values, so the app looks the same).
      box.querySelector('#reload-notice')?.removeAttribute('id')
      const icon = box.querySelector('svg')
      for (const name of ['width', 'height', 'fill', 'stroke', 'stroke-width']) icon?.removeAttribute(name)
      return box.innerHTML
    }
    const rendered = renderToStaticMarkup(
      <div className="app">
        <Page>
          <ReloadNotice />
        </Page>
      </div>
    )
    expect(normalize(staticNotice)).toBe(normalize(rendered))
  })
})
