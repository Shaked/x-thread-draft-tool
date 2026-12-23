import Icon from './Icon'
import Logo from './Logo'
import './Hero.css'

// The top of the sign-in screen: the logo, the app name, one tagline and up to three short points (icon + a few words).
// The logo and the name share one line, centred (the row follows the page direction). The rest is a centred column. English text gets dir="auto", so its full stop stays at the end on a right-to-left page.
export default function Hero({ title, tagline, points = [] }) {
  return (
    <header className="ui-hero">
      <div className="ui-hero__brand">
        <Logo size="lg" />
        <h1 className="ui-hero__title" dir="auto">{title}</h1>
      </div>
      {tagline && <p className="ui-hero__tagline" dir="auto">{tagline}</p>}
      {points.length > 0 && (
        <ul className="ui-hero__points">
          {points.map((point) => (
            <li key={point.text} className="ui-hero__point">
              <Icon name={point.icon} />
              <span dir="auto">{point.text}</span>
            </li>
          ))}
        </ul>
      )}
    </header>
  )
}
