import './PageHeader.css'
import AppBar from '../components/AppBar'
import AppMenu from '../components/AppMenu'
import { Link } from 'react-router-dom'
import Button from './Button'
import Badge from './Badge'
import Logo from './Logo'
import { isAdmin, useCurrentUser } from '../utils/currentUser'

// The top of a page: the menu and back link, the signed-in actions (AppBar), the title and a subtitle.
// `actions` go into the AppBar: in the header from 768 px, in the fixed bottom bar on phones.
// `bar={false}` drops the menu and the bar: a screen for a signed-out visitor (sign-in, a draft that needs sign-in, a shared preview).
export default function PageHeader({ title, subtitle, back, actions, menu = true, bar = true, sticky = false, titleSlot, status }) {
  const admin = isAdmin(useCurrentUser())
  const className = sticky ? 'ui-page-header ui-page-header--sticky' : 'ui-page-header'
  return (
    <header className={className}>
      {bar && (
        <div className="ui-page-header__bar">
          <div className="ui-page-header__nav">
            {menu && <AppMenu />}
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
            {/* Shown only to the admin (#282): `role` comes from /api/auth/me. After the logo or the Back link, never before. */}
            {menu && admin && (
              <span role="status" aria-label="You are the admin">
                <Badge tone="accent">Admin</Badge>
              </span>
            )}
          </div>
          <AppBar>{actions}</AppBar>
        </div>
      )}
      {titleSlot ?? <h1 className="ui-page-header__title">{title}</h1>}
      {subtitle && <p className="ui-page-header__subtitle">{subtitle}</p>}
      {status}
    </header>
  )
}
