import Button from './Button'
import Icon from './Icon'
import Inline from './Inline'
import Stack from './Stack'
import './ThreadLibrary.css'

export default function ThreadLibrary({ continuation, children }) {
  return (
    <div className="ui-thread-library">
      <div className="ui-thread-library__list">{children}</div>
      {continuation && (
        <aside className="ui-thread-library__resume" aria-label="Continue writing">
          <Stack gap={4}>
            <Inline align="between">
              <h2 className="ui-thread-library__heading">Continue writing</h2>
              <Icon name="compose" />
            </Inline>
            {continuation.image && (
              <img
                key={continuation.image}
                className="ui-thread-library__image"
                src={continuation.image}
                alt=""
                loading="lazy"
                onError={(event) => { event.currentTarget.hidden = true }}
              />
            )}
            <Stack gap={2}>
              <h3 className="ui-thread-library__title" dir="auto">{continuation.title}</h3>
              <p className="ui-thread-library__excerpt" dir="auto">{continuation.excerpt}</p>
            </Stack>
            <Button fullWidth to={continuation.to} onClick={continuation.onOpen}>Open draft</Button>
          </Stack>
        </aside>
      )}
    </div>
  )
}
