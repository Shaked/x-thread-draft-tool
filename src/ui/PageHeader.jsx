import './PageHeader.css'
import AppBar from '../components/AppBar'
import AppMenu from '../components/AppMenu'
import { Link } from 'react-router-dom'
import Button from './Button'
import Logo from './Logo'

// The top of a page: the logo and app name (or the Back link), the signed-in actions (AppBar), the menu button last, the title and a subtitle.
// `actions` go into the AppBar: in the header from 768 px, in the fixed bottom bar on phones.
// `bar={false}` drops the menu and the bar: a screen for a signed-out visitor (sign-in, a draft that needs sign-in, a shared preview).
export default function PageHeader({ title, subtitle, back, actions, menu = true, bar = true, sticky = false, titleSlot, status }) {
  const className = sticky ? 'ui-page-header ui-page-header--sticky' : 'ui-page-header'
  return (
    <header className={className}>
      {bar && (
        <div className="ui-page-header__bar">
          <div className="ui-page-header__nav">
            {menu && !back && (
              <Link to="/" className="ui-page-header__brand">
                <Logo />
                <span className="ui-page-header__brand-name">X Thread Draft Tool</span>
              </Link>
            )}
            {back && (
              <Button variant="ghost" size="sm" icon="back" mirror to={back.to} onClick={back.onClick}>
                {back.label}
              </Button>
            )}
          </div>
          <AppBar>{actions}</AppBar>
          {/* Last, at the inline end: the drawer opens from the same edge. The Admin badge lives in the drawer (#954). */}
          {menu && <AppMenu />}
        </div>
      )}
      {titleSlot ?? <h1 className="ui-page-header__title">{title}</h1>}
      {subtitle && <p className="ui-page-header__subtitle">{subtitle}</p>}
      {status}
    </header>
  )
}
