import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PageHeader from '../../src/ui/PageHeader.jsx'
import { CurrentUserContext } from '../../src/utils/currentUser'

vi.mock('../../src/utils/api', () => ({ authApi: { logout: vi.fn() } }))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

function renderHeader(props = {}, user = { login: 'owner', role: 'admin' }) {
  return render(
    <CurrentUserContext.Provider value={user}>
      <MemoryRouter>
        <PageHeader title="Your threads" {...props} />
      </MemoryRouter>
    </CurrentUserContext.Provider>
  )
}

// The bar's direct children in document order, from the inline start: style guide, "Header bar".
const position = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('PageHeader bar order (#954)', () => {
  afterEach(cleanup)

  it('puts the logo and app name first as one link home, and the menu button last', () => {
    const { container } = renderHeader()
    const menu = screen.getByRole('button', { name: 'Menu' })
    const brand = screen.getByRole('link', { name: 'X Thread Draft Tool' })
    expect(brand).toHaveAttribute('href', '/')
    expect(brand.querySelector('svg.ui-logo--md')).not.toBeNull()
    expect(brand.querySelector('.ui-page-header__brand-name')).toHaveTextContent('X Thread Draft Tool')
    expect(position(brand, menu)).toBe(true)
    expect(container.querySelector('.ui-page-header__bar').lastElementChild).toBe(menu)
  })

  it('keeps the Back link first and the menu button last on a page with a Back link', () => {
    const { container } = renderHeader({ title: 'Admin', back: { to: '/', label: 'Back to drafts' } })
    const back = screen.getByRole('link', { name: /Back to drafts/ })
    expect(screen.queryByRole('link', { name: 'X Thread Draft Tool' })).toBeNull()
    expect(position(back, screen.getByRole('button', { name: 'Menu' }))).toBe(true)
    expect(container.querySelector('.ui-page-header__bar').lastElementChild).toBe(screen.getByRole('button', { name: 'Menu' }))
  })

  it('shows no Admin badge in the bar, for the admin or anyone else', () => {
    renderHeader()
    expect(screen.queryByRole('status', { name: 'You are the admin' })).toBeNull()
  })

  it('has no menu button with menu={false}', () => {
    renderHeader({ menu: false })
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
  })
})
