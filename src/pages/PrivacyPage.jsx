import { useCurrentUser } from '../utils/currentUser'
import Button from '../ui/Button'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Section from '../ui/Section'
import Stack from '../ui/Stack'
import { LOCK_TEXT } from '../components/LockNotice'

// #401 (H20): the locked-draft sentences of plan 3.4, in English and Hebrew, on a public page. The sentences are LOCK_TEXT in
// LockNotice.jsx, one copy, shown word for word. Nothing else is shown: no normal-draft sentence and nothing about server keys.
const SECTIONS = [
  { lang: 'en', title: 'Locked drafts' },
  { lang: 'he', title: 'טיוטות נעולות' }
]

export default function PrivacyPage() {
  // Public: a signed-out visitor sees no app menu and no bar (PageHeader bar={false}).
  const user = useCurrentUser()
  return (
    <Page width="narrow">
      <PageHeader title="Privacy" menu={!!user} bar={!!user} />
      <Stack gap={8}>
        {SECTIONS.map(({ lang, title }) => (
          <div key={lang} lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'}>
            <Section title={title}>
              <Stack gap={3}>
                <p>{LOCK_TEXT[lang].short}</p>
                <p>{LOCK_TEXT[lang].details}</p>
              </Stack>
            </Section>
          </div>
        ))}
        {/* Navigation only (not a privacy sentence): a signed-out visitor goes to sign-in. The audit needs a control on phones. */}
        <Button variant="secondary" to="/">Back to the app</Button>
      </Stack>
    </Page>
  )
}
