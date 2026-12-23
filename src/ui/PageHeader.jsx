import './PageHeader.css'
import AppBar from '../components/AppBar'
import AppMenu from '../components/AppMenu'
import { Link } from 'react-router-dom'
import Button from './Button'
import Logo from './Logo'
import { useCurrentUser } from '../utils/currentUser'

// The logo and app name as one link to `/`. `lockup` is the 'left' treatment: the logo on its mount and the name on two lines.
function Brand({ lockup }) {
  if (!lockup) {
    return (
      <Link to="/" className="ui-page-header__brand">
        <Logo />
        <span className="ui-page-header__brand-name">X Thread Draft Tool</span>
      </Link>
    )
  }
  return (
    <Link to="/" className="ui-page-header__brand ui-page-header__brand--lockup">
      <span className="ui-page-header__brand-mount">
        <Logo />
      </span>
      <span className="ui-page-header__brand-name">
        <span className="ui-page-header__brand-lead">X Thread</span> <span className="ui-page-header__brand-tail">Draft Tool</span>
      </span>
    </Link>
  )
}

// The first thing in the bar: the Back link, or the brand on a page with a menu and no Back link.
function Lead({ back, menu, lockup }) {
  if (!back) return menu ? <Brand lockup={lockup} /> : null
  return (
    <Button variant="ghost" size="sm" icon="back" mirror to={back.to} onClick={back.onClick}>
      {back.label}
    </Button>
  )
}

// The top of a page: the logo and app name (or the Back link), the signed-in actions (AppBar), the menu button last, the title and a subtitle.
// `actions` go into the AppBar: in the header from 768 px, in the fixed bottom bar on phones.
// `bar={false}` drops the menu and the bar: a screen for a signed-out visitor (sign-in, a draft that needs sign-in, a shared preview).
// The bar has two layouts (#961): 'right' (brand first, menu button last, drawer on the inline end edge) and 'left' (the menu button first,
// its glyph on the content's start edge, the drawer on the inline start edge, and the brand as a two-line lockup with a running stitch under it).
// The feature flag `header` chooses: /api/auth/me answers what this account gets (`user.flags.header`, #956). Anything else is 'right'.
// `layout` overrides the flag; pages do not pass it.
// `below` is a node rendered last, under the status, so it sticks with a sticky header (the mark mode toolbar).
// `barStatus` is a badge drawn in the bar, after the Back link. `compact` moves the title into the bar too, so the header is one row shorter.
export default function PageHeader({ title, subtitle, back, actions, menu = true, bar = true, sticky = false, titleSlot, status, barStatus, compact = false, below, layout }) {
  const heading = titleSlot ?? <h1 className="ui-page-header__title">{title}</h1>
  const flag = useCurrentUser()?.flags?.header
  const left = (layout ?? flag) === 'left'
  const className = ['ui-page-header', sticky && 'ui-page-header--sticky', left && 'ui-page-header--left'].filter(Boolean).join(' ')
  return (
    <header className={className}>
      {bar && (
        <div className="ui-page-header__bar">
          {/* 'left': first, at the inline start; the drawer opens from the same edge. */}
          {menu && left && <AppMenu side="start" />}
          <div className="ui-page-header__nav">
            <Lead back={back} menu={menu} lockup={left} />
            {compact && heading}
          </div>
          {barStatus}
          <AppBar>{actions}</AppBar>
          {/* 'right': last, at the inline end; the drawer opens from the same edge. The Admin badge lives in the drawer (#954). */}
          {menu && !left && <AppMenu />}
        </div>
      )}
      {!compact && heading}
      {subtitle && <p className="ui-page-header__subtitle">{subtitle}</p>}
      {status}
      {below}
    </header>
  )
}
