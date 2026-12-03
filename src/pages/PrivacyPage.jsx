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
  return (
    <Page width="narrow">
      <PageHeader title="Privacy" />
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
      </Stack>
    </Page>
  )
}
