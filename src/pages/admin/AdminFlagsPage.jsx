import { useEffect, useState } from 'react'
import Banner from '../../ui/Banner'
import RetryBanner from '../../ui/RetryBanner'
import SegmentedControl from '../../ui/SegmentedControl'
import Section from '../../ui/Section'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import { useToast } from '../../ui/Toast'
import { adminApi } from '../../utils/api'
import { applyFlags, FLAGS_CHANGED } from '../../utils/skin'

const LOOKS = [
  { value: 'default', label: 'Purple' },
  { value: 'rare', label: 'Rare UI' }
]

const KITS = [
  { value: 'default', label: 'Plain components' },
  { value: 'rare', label: 'Rare UI components' }
]

const SHARE_VIEWS = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' }
]

const MARKS = SHARE_VIEWS

const MARK_BRUSH = SHARE_VIEWS

const OFF_ON = ['share_views', 'marks', 'mark_brush', 'mark_media', 'mark_kinds', 'mark_hooks', 'slim_header', 'writing_rules']
const WRITE_CARD = [
  { value: 'get_draft_only', label: 'One card, at the end' },
  { value: 'every_write', label: 'A card after each save' }
]

const HEADERS = [
  { value: 'right', label: 'Menu on the right' },
  { value: 'left', label: 'Menu on the left' }
]

const AUDIENCES = [
  { value: 'none', label: 'Nobody' },
  { value: 'admin', label: 'Admin only' },
  { value: 'all', label: 'Everyone' }
]

const ENCRYPTION_LABELS = { shadow: 'Keep a copy and check it (default)', no: 'Skip my old drafts', yes: 'Delete the plain copy' }

const flagOf = (flags, name) => flags.find((item) => item.name === name)

const valueOf = (flags, name) => {
  const flag = flagOf(flags, name)
  return flag?.value ?? flag?.default ?? 'default'
}

const effectiveOf = (flags, name) => {
  const flag = flagOf(flags, name)
  return flag?.effective ?? flag?.default ?? 'default'
}

const copyToDevice = (flags) => applyFlags({ look: effectiveOf(flags, 'look'), components: effectiveOf(flags, 'components') })

export default function AdminFlagsPage() {
  const [state, setState] = useState({ status: 'loading', flags: [] })
  const [failure, setFailure] = useState(null)
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  const load = () =>
    adminApi
      .flags()
      .then((flags) => {
        copyToDevice(flags)
        setState({ status: 'ready', flags })
      })
      .catch(() => setState({ status: 'error', flags: [] }))

  useEffect(() => {
    load()
  }, [])

  const save = (name, field, next) => {
    if (saving) return
    setSaving(true)
    setFailure(null)
    adminApi
      .setFlag(name, { [field]: next })
      .then((flags) => {
        copyToDevice(flags)
        setState({ status: 'ready', flags })
        window.dispatchEvent(new Event(FLAGS_CHANGED))
        toast({ message: 'Flag saved.' })
      })
      .catch((err) => {
        const message = err.code === 'sign_in_cancelled' ? err.message : `Could not save the flag (${err.message || 'no answer'}). Nothing changed.`
        setFailure({ name, message })
      })
      .finally(() => setSaving(false))
  }

  const controls = (name) => ({
    flags: state.flags,
    name,
    saving,
    error: failure?.name === name ? failure.message : null,
    choose: (field) => (next) => save(name, field, next)
  })

  if (state.status === 'loading') return <Skeleton variant="card" lines={3} />
  if (state.status === 'error') {
    return (
      <RetryBanner onRetry={() => { setState({ status: 'loading', flags: [] }); load() }}>Could not load the feature flags.</RetryBanner>
    )
  }

  return (
    <Stack gap={8}>
      <Section title="Look" headingLevel={2} description="Colours, corner radius, shadows and motion for every page and component. The audience says who gets the choice; everyone else sees the purple look.">
        <FlagControls {...controls('look')} legend="Look" options={LOOKS} />
      </Section>
      <Section title="Components" headingLevel={2} description="The real Rare UI components for the theme choice in the menu, Delete draft in the list, the character count and the toast. The audience says who gets the choice; everyone else sees the plain components. They take the colours of the look above.">
        <Stack gap={4}>
          <FlagControls {...controls('components')} legend="Components" options={KITS} />
          <Banner tone="info" role="none">
            <p>
              The Rare UI look is inspired by the{' '}
              <a href="https://rareui.com" target="_blank" rel="noreferrer">
                Rare UI
              </a>{' '}
              project, and the Rare UI components are copied from it under its licence (MIT with Commons Clause and
              attribution); this link is the credit. Light, dark and Hebrew right-to-left layouts work with every choice.
            </p>
          </Banner>
        </Stack>
      </Section>
      {flagOf(state.flags, 'share_views') && (
        <Section title="Share view log" headingLevel={2} description={flagOf(state.flags, 'share_views').meaning}>
          <FlagControls {...controls('share_views')} legend="Share view log" options={SHARE_VIEWS} />
        </Section>
      )}
      <EncryptionSection {...controls('encryption')} />
      {flagOf(state.flags, 'header') && (
        <Section title="Top bar" headingLevel={2} description="Where the menu button sits on signed-in pages. The audience says who gets the choice; everyone else has the menu on the right.">
          <FlagControls {...controls('header')} legend="Top bar" options={HEADERS} />
        </Section>
      )}
      {flagOf(state.flags, 'marks') && (
        <Section title="Marks" headingLevel={2} description="Mark mode in the editor: tap words to mark what an AI app should fix.">
          <FlagControls {...controls('marks')} legend="Marks" options={MARKS} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_brush') && (
        <Section title="Mark brush" headingLevel={2} description="Mark mode: swipe across words to mark them, and remove one word from a mark.">
          <FlagControls {...controls('mark_brush')} legend="Mark brush" options={MARK_BRUSH} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_media') && (
        <Section title="Mark media" headingLevel={2} description="Mark mode: mark images and embedded posts, and ask the AI for media or a diagram.">
          <FlagControls {...controls('mark_media')} legend="Mark media" options={SHARE_VIEWS} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_kinds') && (
        <Section title="Markers" headingLevel={2} description="Markers of your own next to the fixed mark kinds, and markers suggested from the notes of past marks.">
          <FlagControls {...controls('mark_kinds')} legend="Markers" options={SHARE_VIEWS} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_hooks') && (
        <Section title="Go in Mark mode" headingLevel={2} description="Save Grok Bots and send selected marks to one bot. Requires Marks.">
          <FlagControls {...controls('mark_hooks')} legend="Go in Mark mode" options={MARKS} />
        </Section>
      )}
      {flagOf(state.flags, 'slim_header') && (
        <Section title="Slim editor header" headingLevel={2} description="A shorter top bar in the editor, so more of the thread fits on a phone.">
          <FlagControls {...controls('slim_header')} legend="Slim editor header" options={SHARE_VIEWS} />
        </Section>
      )}
      {flagOf(state.flags, 'writing_rules') && (
        <Section title="Writing rules" headingLevel={2} description="Each account keeps its own list of rules, under Writing rules in the menu. In the editor, Check rules checks a draft against it.">
          <FlagControls {...controls('writing_rules')} legend="Writing rules" options={SHARE_VIEWS} />
        </Section>
      )}
      {flagOf(state.flags, 'mcp_write_card') && (
        <Section title="MCP write card" headingLevel={2} description="AI apps show a card after each save, or one card at the end, from get_draft.">
          <FlagControls {...controls('mcp_write_card')} legend="MCP write card" options={WRITE_CARD} />
        </Section>
      )}
    </Stack>
  )
}

const removableText = (options, value) =>
  `Everyone has had “${options.find((option) => option.value === value)?.label ?? value}” for 30 days or more. Remove this flag and keep that behaviour.`

function FlagControls({ flags, name, legend, options, choose, saving, error }) {
  const flag = flagOf(flags, name)
  return (
    <Stack gap={4}>
      <SegmentedControl disabled={saving} legend={legend} value={valueOf(flags, name)} options={options} onChange={choose('value')} orientation={(options.length === 2 && !OFF_ON.includes(name)) || name === 'encryption' ? 'column' : 'row'} />
      <SegmentedControl disabled={saving} legend="Who gets it" value={flag?.audience ?? 'admin'} options={AUDIENCES} onChange={choose('audience')} help={flag?.removable ? removableText(options, flag.value) : undefined} />
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </Stack>
  )
}

function EncryptionSection(controls) {
  const flag = flagOf(controls.flags, 'encryption')
  if (!flag) return null
  const options = flag.values.map((value) => ({ value, label: ENCRYPTION_LABELS[value] ?? value }))
  return (
    <Section title="Old drafts" headingLevel={2} description={flag.meaning}>
      <Stack gap={4}>
        <FlagControls {...controls} legend="Old drafts" options={options} />
        {flag.value === 'yes' && flag.audience !== 'none' && (
          <Banner tone="info" role="none">
            The next encryption run deletes the plain copy of old drafts for {flag.audience === 'all' ? 'every account' : 'the admin accounts'}, and you cannot restore them from it.
          </Banner>
        )}
      </Stack>
    </Section>
  )
}
