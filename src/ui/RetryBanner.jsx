import Banner from './Banner'
import Button from './Button'

// The error box of a page or list whose data did not load: the message and a "Try again" button.
export default function RetryBanner({ onRetry, children }) {
  return (
    <Banner
      tone="danger"
      role="alert"
      actions={
        <Button variant="secondary" size="sm" icon="sync" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {children}
    </Banner>
  )
}
