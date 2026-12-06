import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import XThreadPreviewPage from '../../src/pages/XThreadPreviewPage.jsx'
import PageHeader from '../../src/ui/PageHeader.jsx'

afterEach(() => vi.restoreAllMocks())

// Style guide, "Logo": a signed-out screen shows the md logo and the app name once, as one link to `/`.
function expectBrandLinkHome(container) {
  const link = screen.getByRole('link', { name: 'X Thread Draft Tool' })
  expect(link.getAttribute('href')).toBe('/')
  const logos = container.querySelectorAll('svg.ui-logo')
  expect(logos).toHaveLength(1)
  expect(logos[0].classList.contains('ui-logo--md')).toBe(true)
  expect(logos[0].getAttribute('aria-hidden')).toBe('true')
  expect(link.contains(logos[0])).toBe(true)
}

describe('logo on the shared preview', () => {
  it('shows the logo linking home above the thread', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>hello</p>', { status: 200 })))
    const { container } = render(
      <MemoryRouter initialEntries={['/x-thread-preview/tok']}>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </MemoryRouter>
    )
    await screen.findByTitle('Thread preview')
    expectBrandLinkHome(container)
  })

  it('shows the logo when the link fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))
    const { container } = render(
      <MemoryRouter initialEntries={['/x-thread-preview/tok']}>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </MemoryRouter>
    )
    await screen.findByRole('alert')
    expectBrandLinkHome(container)
  })
})

describe('logo on the draft page that asks for sign-in', () => {
  it('shows the logo linking home above the title, with no bar', () => {
    const { container } = render(
      <MemoryRouter>
        <PageHeader title="Sign in to open this draft" menu={false} bar={false} brand />
      </MemoryRouter>
    )
    expectBrandLinkHome(container)
    const h1 = container.querySelector('h1')
    const link = screen.getByRole('link', { name: 'X Thread Draft Tool' })
    expect(link.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
