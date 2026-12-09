import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

// The second value of the header layout (#961): the menu button first, the drawer on the inline start edge, the brand as a lockup.
describe("PageHeader layout 'left' (#961)", () => {
  afterEach(cleanup)

  it('puts the menu button first and the brand after it, still one link home with the full app name', () => {
    const { container } = renderHeader({ layout: 'left' })
    const menu = screen.getByRole('button', { name: 'Menu' })
    const brand = screen.getByRole('link', { name: 'X Thread Draft Tool' })
    expect(container.querySelector('.ui-page-header--left')).not.toBeNull()
    expect(container.querySelector('.ui-page-header__bar').firstElementChild).toBe(menu)
    expect(position(menu, brand)).toBe(true)
    expect(brand).toHaveAttribute('href', '/')
    // The designed treatment: one md logo on its mount, and the name in two parts.
    expect(brand.querySelectorAll('svg.ui-logo--md')).toHaveLength(1)
    expect(brand.querySelector('.ui-page-header__brand-mount svg.ui-logo')).not.toBeNull()
    expect(brand.querySelector('.ui-page-header__brand-lead')).toHaveTextContent('X Thread')
    expect(brand.querySelector('.ui-page-header__brand-tail')).toHaveTextContent('Draft Tool')
    expect(brand.querySelector('.ui-page-header__brand-name')).toHaveTextContent('X Thread Draft Tool')
  })

  it('opens the drawer on the inline start edge, titled "Menu", with no second brand and the Admin badge inside only', () => {
    renderHeader({ layout: 'left' })
    expect(screen.queryByRole('status', { name: 'You are the admin' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const drawer = screen.getByRole('dialog', { name: 'Menu' })
    expect(drawer.closest('.ui-dialog')).toHaveClass('ui-dialog--sheet-start')
    expect(drawer.closest('.ui-dialog')).not.toHaveClass('ui-dialog--sheet-end')
    expect(within(drawer).queryByText(/X Thread/)).toBeNull()
    expect(drawer.querySelector('.ui-logo')).toBeNull()
    expect(within(drawer).getByRole('status', { name: 'You are the admin' })).toBeInTheDocument()
  })

  it('shows no Admin badge anywhere to a normal user', () => {
    renderHeader({ layout: 'left' }, { login: 'someone', role: 'user' })
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('status', { name: 'You are the admin' })).toBeNull()
  })

  it('keeps the menu button first on a page with a Back link; Back takes the brand\'s place', () => {
    const { container } = renderHeader({ layout: 'left', title: 'Admin', back: { to: '/', label: 'Back to drafts' } })
    const menu = screen.getByRole('button', { name: 'Menu' })
    const back = screen.getByRole('link', { name: /Back to drafts/ })
    expect(screen.queryByRole('link', { name: 'X Thread Draft Tool' })).toBeNull()
    expect(container.querySelector('.ui-page-header__bar').firstElementChild).toBe(menu)
    expect(container.querySelector('.ui-page-header__nav').firstElementChild).toBe(back)
  })

  it('has no menu button and no brand with menu={false}', () => {
    renderHeader({ layout: 'left', menu: false })
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'X Thread Draft Tool' })).toBeNull()
  })
})

describe("PageHeader layout 'right' is the default (#961)", () => {
  afterEach(cleanup)

  it('renders the same bar with no layout prop, with layout="right" and with an unknown value', () => {
    const plain = renderHeader().container.querySelector('.ui-page-header').outerHTML
    cleanup()
    const right = renderHeader({ layout: 'right' }).container.querySelector('.ui-page-header').outerHTML
    cleanup()
    const other = renderHeader({ layout: 'middle' }).container.querySelector('.ui-page-header').outerHTML
    expect(right).toBe(plain)
    expect(other).toBe(plain)
    expect(plain).not.toContain('ui-page-header--left')
  })

  it('opens the drawer on the inline end edge', () => {
    renderHeader()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('dialog', { name: 'Menu' }).closest('.ui-dialog')).toHaveClass('ui-dialog--sheet-end')
  })
})
