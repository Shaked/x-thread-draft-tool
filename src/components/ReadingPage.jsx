import { Link } from 'react-router-dom'
import Icon from '../ui/Icon'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import './ReadingPage.css'

const drafts = { to: '/', label: 'Back to drafts' }

export default function ReadingPage({ title, back = drafts, actions, related, children }) {
  return (
    <Page width="narrow">
      <div className="reading-page">
        <PageHeader title={title} back={back} actions={actions} />
        {related && (
          <Link to={related.to} className="reading-page__related" aria-label={related.label}>
            <span>
              {related.label}
              <span>{related.description}</span>
            </span>
            <Icon name="next" mirror />
          </Link>
        )}
        {children}
      </div>
    </Page>
  )
}
