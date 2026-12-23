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

// The feature flag `header` chooses the layout (#961): /api/auth/me answers `user.flags.header` after the audience is applied (#956).
describe('PageHeader follows the header flag of the signed-in account (#961)', () => {
  afterEach(cleanup)
  const first = (container) => container.querySelector('.ui-page-header__bar').firstElementChild
  const last = (container) => container.querySelector('.ui-page-header__bar').lastElementChild

  it("flag 'left': the menu button is first and the drawer opens on the inline start edge", () => {
    const { container } = renderHeader({}, { login: 'owner', role: 'admin', flags: { header: 'left' } })
    expect(first(container)).toBe(screen.getByRole('button', { name: 'Menu' }))
    expect(container.querySelector('.ui-page-header__brand--lockup')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('dialog', { name: 'Menu' }).closest('.ui-dialog')).toHaveClass('ui-dialog--sheet-start')
  })

  it("flag 'left' reaches a normal account too (audience all), with no Admin badge", () => {
    const { container } = renderHeader({}, { login: 'someone', role: 'user', flags: { header: 'left' } })
    expect(first(container)).toBe(screen.getByRole('button', { name: 'Menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('status', { name: 'You are the admin' })).toBeNull()
  })

  it.each([
    ["flag 'right'", { login: 'owner', role: 'admin', flags: { header: 'right' } }],
    ['no flags in the answer', { login: 'owner', role: 'admin' }],
    ['an unknown value', { login: 'owner', role: 'admin', flags: { header: 'middle' } }],
    ['nobody signed in', null]
  ])('%s: the menu button is last and the drawer opens on the inline end edge', (_name, user) => {
    const { container } = renderHeader({}, user)
    expect(last(container)).toBe(screen.getByRole('button', { name: 'Menu' }))
    expect(container.querySelector('.ui-page-header--left')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('dialog', { name: 'Menu' }).closest('.ui-dialog')).toHaveClass('ui-dialog--sheet-end')
  })

  it('the layout prop wins over the flag', () => {
    const { container } = renderHeader({ layout: 'right' }, { login: 'owner', role: 'admin', flags: { header: 'left' } })
    expect(last(container)).toBe(screen.getByRole('button', { name: 'Menu' }))
  })
})
