import './BrandLink.css'
import { Link } from 'react-router-dom'
import Logo from './Logo'

// The logo and the app name, one link to the home page. Used in the header bar (PageHeader) and at the top of the signed-out
// screens (a shared preview, a draft that needs sign-in). Size md only; style guide, "Logo".
export default function BrandLink() {
  return (
    <Link to="/" className="ui-brand-link">
      <Logo />
      <span className="ui-brand-link__name">X Thread Draft Tool</span>
    </Link>
  )
}
