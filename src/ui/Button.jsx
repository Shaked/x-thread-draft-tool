import { useId } from 'react'
import { Link } from 'react-router-dom'
import BrandMark from './BrandMark'
import Icon from './Icon'
import './Button.css'

// The inside of a button: its icon (or the spinner while loading) and its label. Both labels share one grid cell,
// so the button keeps its width; the one not shown is hidden from screen readers too.
function ButtonContent({ icon, brand, mirror, loading, loadingLabel, children }) {
  return (
    <>
      {loading ? (
        <span className="ui-button__spinner" aria-hidden="true" />
      ) : brand ? (
        <BrandMark name={brand} />
      ) : (
        icon && <Icon name={icon} mirror={mirror} />
      )}
      <span className="ui-button__stack">
        <span className={`ui-button__text${loading ? ' ui-button__text--inactive' : ''}`} aria-hidden={loading || undefined}>
          {children}
        </span>
        {loading && <span className="ui-button__text">{loadingLabel ?? children}</span>}
      </span>
    </>
  )
}

function buttonClass({ variant, size, fullWidth, reserve }) {
  return ['ui-button', `ui-button--${variant}`, `ui-button--${size}`, fullWidth && 'ui-button--full', reserve && 'ui-button--reserve'].filter(Boolean).join(' ')
}

// A button, or a link that looks like one (`to` or `href`). `loading` keeps the width and ignores clicks.
// `brand` ("github" or "x") puts that provider's mark before the text (sign-in buttons only).
// `disabledReason` keeps the button focusable (aria-disabled) and shows the reason as help text.
// `reserve` keeps the button's space but shows nothing (visibility: hidden also hides it from screen readers and the tab key) (a place held for a button that may come, #847).
// `haspopup`, `expanded` and `controls` describe a button that opens a menu (see Menu). `ariaCurrent` ("page") marks the link of the open page.
export default function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  brand,
  mirror = false,
  loading = false,
  loadingLabel,
  disabled = false,
  disabledReason,
  fullWidth = false,
  reserve = false,
  type = 'button',
  to,
  href,
  onClick,
  ariaLabel,
  title,
  haspopup,
  expanded,
  controls,
  ariaCurrent,
  children
}) {
  const reasonId = useId()
  const blocked = disabled || loading || !!disabledReason
  const className = buttonClass({ variant, size, fullWidth, reserve })

  const handleClick = (event) => {
    if (blocked) {
      event.preventDefault()
      return
    }
    onClick?.(event)
  }

  const shared = {
    className,
    onClick: handleClick,
    'aria-disabled': disabled || disabledReason ? true : undefined,
    'aria-label': ariaLabel,
    'aria-haspopup': haspopup,
    'aria-expanded': expanded,
    'aria-controls': controls,
    'aria-current': ariaCurrent,
    'aria-describedby': disabledReason ? reasonId : undefined,
    title: disabledReason || title
  }
  const content = <ButtonContent icon={icon} brand={brand} mirror={mirror} loading={loading} loadingLabel={loadingLabel}>{children}</ButtonContent>

  let control
  if (to) control = <Link to={to} {...shared}>{content}</Link>
  else if (href) control = <a href={href} {...shared}>{content}</a>
  else {
    control = (
      <button type={type} disabled={disabled && !disabledReason} aria-busy={loading || undefined} {...shared}>
        {content}
      </button>
    )
  }

  return (
    <>
      {control}
      {disabledReason && (
        <span id={reasonId} className="ui-button__reason">
          {disabledReason}
        </span>
      )}
    </>
  )
}
