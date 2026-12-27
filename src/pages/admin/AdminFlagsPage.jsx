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

// The value labels name the value only; "Who gets it" says who gets it (Shaked, 2026-12-09, #963). Each flag has a value and an audience (#956): who gets the value. The server applies it; this page only sets both.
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

// Off and On, like the share view log (draft-marks plan section 8).
const MARKS = SHARE_VIEWS

// Also Off and On (draft-marks-brush plan section 5).
const MARK_BRUSH = SHARE_VIEWS

// The flags with the short labels Off and On: their choices sit in one row.
const OFF_ON = ['share_views', 'marks', 'mark_brush', 'mark_media', 'mark_kinds', 'slim_header', 'writing_rules']
// The MCP write tools draw a card after each save, or only the one card get_draft shows at the end (#984).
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

// What the encryption flag does with old drafts (the job `scripts/encrypt-drafts.mjs`, #391). The words of each value
// are here; the allowed values, the default and the meaning come from the server.
const ENCRYPTION_LABELS = { shadow: 'Keep a copy and check it (default)', no: 'Skip my old drafts', yes: 'Delete the plain copy' }

const flagOf = (flags, name) => flags.find((item) => item.name === name)

// The value the flag stores, else the server's default for the flag.
const valueOf = (flags, name) => {
  const flag = flagOf(flags, name)
  return flag?.value ?? flag?.default ?? 'default'
}

// What this admin gets from the flag after its audience is applied: the look and the components of this device.
const effectiveOf = (flags, name) => {
  const flag = flagOf(flags, name)
  return flag?.effective ?? flag?.default ?? 'default'
}

const copyToDevice = (flags) => applyFlags({ look: effectiveOf(flags, 'look'), components: effectiveOf(flags, 'components') })

// Feature flags (#483, #956), the same as GET and POST /api/admin/flags and the admin_list_flags and admin_set_flag tools.
// Every flag stores its value and its audience on the server; the app of each account learns what it gets from /api/auth/me.
export default function AdminFlagsPage() {
  const [state, setState] = useState({ status: 'loading', flags: [] })
  const [failed, setFailed] = useState('')
  const toast = useToast()

  const load = () =>
    adminApi
      .flags()
      .then((flags) => {
        // The server is the source of truth: another browser or the MCP tool may have changed a flag since this app started.
        copyToDevice(flags)
        setState({ status: 'ready', flags })
      })
      .catch(() => setState({ status: 'error', flags: [] }))

  useEffect(() => {
    load()
  }, [])

  const choose = (name) => (field) => (next) => {
    setFailed('')
    adminApi
      .setFlag(name, { [field]: next })
      .then((flags) => {
        copyToDevice(flags)
        setState({ status: 'ready', flags })
        window.dispatchEvent(new Event(FLAGS_CHANGED))
        toast({ message: 'Flag saved.' })
      })
      .catch((err) => setFailed(err.code === 'sign_in_cancelled' ? err.message : `Could not save the flag (${err.message || 'no answer'}). Nothing changed.`))
  }

  if (state.status === 'loading') return <Skeleton variant="card" lines={3} />
  if (state.status === 'error') {
    return (
      <RetryBanner onRetry={() => { setState({ status: 'loading', flags: [] }); load() }}>Could not load the feature flags.</RetryBanner>
    )
  }

  return (
    <Stack gap={8}>
      {failed && <Banner tone="danger" role="alert">{failed}</Banner>}
      <Section title="Look" headingLevel={2} description="Colours, corner radius, shadows and motion for every page and component. The audience says who gets the choice; everyone else sees the purple look.">
        <FlagControls flags={state.flags} name="look" legend="Look" options={LOOKS} choose={choose('look')} />
      </Section>
      <Section title="Components" headingLevel={2} description="The real Rare UI components for the theme choice in the menu, Delete draft in the list, the character count and the toast. The audience says who gets the choice; everyone else sees the plain components. They take the colours of the look above.">
        <Stack gap={4}>
          <FlagControls flags={state.flags} name="components" legend="Components" options={KITS} choose={choose('components')} />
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
          <FlagControls flags={state.flags} name="share_views" legend="Share view log" options={SHARE_VIEWS} choose={choose('share_views')} />
        </Section>
      )}
      <EncryptionSection flags={state.flags} choose={choose('encryption')} />
      {flagOf(state.flags, 'header') && (
        <Section title="Top bar" headingLevel={2} description="Where the menu button sits on signed-in pages. The audience says who gets the choice; everyone else has the menu on the right.">
          <FlagControls flags={state.flags} name="header" legend="Top bar" options={HEADERS} choose={choose('header')} />
        </Section>
      )}
      {flagOf(state.flags, 'marks') && (
        <Section title="Marks" headingLevel={2} description="Mark mode in the editor: tap words to mark what an AI app should fix.">
          <FlagControls flags={state.flags} name="marks" legend="Marks" options={MARKS} choose={choose('marks')} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_brush') && (
        <Section title="Mark brush" headingLevel={2} description="Mark mode: swipe across words to mark them, and remove one word from a mark.">
          <FlagControls flags={state.flags} name="mark_brush" legend="Mark brush" options={MARK_BRUSH} choose={choose('mark_brush')} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_media') && (
        <Section title="Mark media" headingLevel={2} description="Mark mode: mark images and embedded posts, and ask the AI for media or a diagram.">
          <FlagControls flags={state.flags} name="mark_media" legend="Mark media" options={SHARE_VIEWS} choose={choose('mark_media')} />
        </Section>
      )}
      {flagOf(state.flags, 'mark_kinds') && (
        <Section title="Markers" headingLevel={2} description="Markers of your own next to the fixed mark kinds, and markers suggested from the notes of past marks.">
          <FlagControls flags={state.flags} name="mark_kinds" legend="Markers" options={SHARE_VIEWS} choose={choose('mark_kinds')} />
        </Section>
      )}
      {flagOf(state.flags, 'slim_header') && (
        <Section title="Slim editor header" headingLevel={2} description="A shorter top bar in the editor, so more of the thread fits on a phone.">
          <FlagControls flags={state.flags} name="slim_header" legend="Slim editor header" options={SHARE_VIEWS} choose={choose('slim_header')} />
        </Section>
      )}
      {flagOf(state.flags, 'writing_rules') && (
        <Section title="Writing rules" headingLevel={2} description="Each account keeps its own list of rules, under Writing rules in the menu. In the editor, Check rules checks a draft against it.">
          <FlagControls flags={state.flags} name="writing_rules" legend="Writing rules" options={SHARE_VIEWS} choose={choose('writing_rules')} />
        </Section>
      )}
      {flagOf(state.flags, 'mcp_write_card') && (
        <Section title="MCP write card" headingLevel={2} description="AI apps show a card after each save, or one card at the end, from get_draft.">
          <FlagControls flags={state.flags} name="mcp_write_card" legend="MCP write card" options={WRITE_CARD} choose={choose('mcp_write_card')} />
        </Section>
      )}
    </Stack>
  )
}

// The line under a flag that can be removed (#975a): everyone has had this value for 30 days or more. The value label is the option's label.
const removableText = (options, value) =>
  `Everyone has had “${options.find((option) => option.value === value)?.label ?? value}” for 30 days or more. Remove this flag and keep that behaviour.`

// The value of one flag and the audience that gets it.
function FlagControls({ flags, name, legend, options, choose }) {
  const flag = flagOf(flags, name)
  return (
    <Stack gap={4}>
      <SegmentedControl legend={legend} value={valueOf(flags, name)} options={options} onChange={choose('value')} orientation={(options.length === 2 && !OFF_ON.includes(name)) || name === 'encryption' ? 'column' : 'row'} />
      <SegmentedControl legend="Who gets it" value={flag?.audience ?? 'admin'} options={AUDIENCES} onChange={choose('audience')} help={flag?.removable ? removableText(options, flag.value) : undefined} />
    </Stack>
  )
}

function EncryptionSection({ flags, choose }) {
  const flag = flagOf(flags, 'encryption')
  if (!flag) return null
  const options = flag.values.map((value) => ({ value, label: ENCRYPTION_LABELS[value] ?? value }))
  return (
    <Section title="Old drafts" headingLevel={2} description={flag.meaning}>
      <Stack gap={4}>
        <FlagControls flags={flags} name="encryption" legend="Old drafts" options={options} choose={choose} />
        {flag.value === 'yes' && flag.audience !== 'none' && (
          <Banner tone="info" role="none">
            The next encryption run deletes the plain copy of old drafts for {flag.audience === 'all' ? 'every account' : 'the admin accounts'}, and you cannot restore them from it.
          </Banner>
        )}
      </Stack>
    </Section>
  )
}
