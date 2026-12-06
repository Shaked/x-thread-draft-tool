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

// The bar's items in document order, from the inline start: style guide, "Header bar".
const barItems = (container) => Array.from(container.querySelector('.ui-page-header__nav').children)
const position = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('PageHeader bar order (#867)', () => {
  afterEach(cleanup)

  it('puts the menu button first, then the logo and app name as one link home, then the Admin badge', () => {
    const { container } = renderHeader()
    const menu = screen.getByRole('button', { name: 'Menu' })
    const brand = screen.getByRole('link', { name: 'X Thread Draft Tool' })
    const badge = screen.getByRole('status', { name: 'You are the admin' })
    expect(brand).toHaveAttribute('href', '/')
    expect(brand.querySelector('svg.ui-logo--md')).not.toBeNull()
    expect(brand.querySelector('.ui-page-header__brand-name')).toHaveTextContent('X Thread Draft Tool')
    expect(position(menu, brand)).toBe(true)
    expect(position(brand, badge)).toBe(true)
    // Nothing sits between the menu button and the logo.
    const items = barItems(container)
    expect(items.indexOf(brand)).toBe(items.indexOf(menu) + 1)
  })

  it('shows no logo on a page with a Back link, and the badge follows the Back link', () => {
    renderHeader({ title: 'Admin', back: { to: '/', label: 'Back to drafts' } })
    const back = screen.getByRole('link', { name: /Back to drafts/ })
    expect(screen.queryByRole('link', { name: 'X Thread Draft Tool' })).toBeNull()
    expect(position(back, screen.getByRole('status', { name: 'You are the admin' }))).toBe(true)
  })

  it('shows no Admin badge to a normal user', () => {
    renderHeader({}, { login: 'bob', role: 'user' })
    expect(screen.queryByRole('status', { name: 'You are the admin' })).toBeNull()
    expect(screen.getByRole('link', { name: 'X Thread Draft Tool' })).toHaveAttribute('href', '/')
  })
})
