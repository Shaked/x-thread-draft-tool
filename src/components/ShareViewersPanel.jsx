import { Fragment, useEffect, useState } from 'react'
import { adminApi, draftsApi } from '../utils/api'
import { isAdmin } from '../utils/currentUser'
import Dialog, { useConfirm } from '../ui/Dialog'
import { useToast } from '../ui/Toast'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import Skeleton from '../ui/Skeleton'
import { agoText } from './HistoryPanel'
import './ShareViewersPanel.css'

// The Viewers panel (E636 task S5, #673): who opened the share links of a draft, as the owner sees it. It reads and clears
// the list that the API keeps (#672). English, like the rest of the editor. Names and text are user text: dir="auto".

const EMPTY = { total_views: 0, unique_viewers: 0, viewers: [] }

// The owner's share_views switch (#671): 'on', 'off', or 'unknown' when the flags cannot be read.
const recordingOf = (flags) => {
  const flag = flags?.find((item) => item.name === 'share_views')
  const value = flag?.effective ?? flag?.value
  return value === 'on' || value === 'off' ? value : 'unknown'
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })

/** The English name of a country code ("IL" becomes "Israel"); the code itself when no name is known. */
function countryName(code) {
  if (!code) return 'Country unknown'
  try {
    return regionNames.of(code) ?? code
  } catch {
    return code
  }
}

const DEVICES = { desktop: 'Desktop', phone: 'Phone', tablet: 'Tablet' }
const deviceName = (device) => DEVICES[device] ?? 'Device unknown'

// Items of one line, joined by a middle dot.
function Meta({ items }) {
  return (
    <p className="viewer__meta">
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && ' · '}
          <span>{item}</span>
        </Fragment>
      ))}
    </p>
  )
}

/** The Viewers button, next to Share, for an admin (D8: the owner's own drafts first); nothing for anyone else. */
export default function ShareViewersPanel({ draftId, user }) {
  return isAdmin(user) ? <ViewersButton draftId={draftId} /> : null
}

// The button and the dialog it opens. The list loads each time the dialog opens.
function ViewersButton({ draftId }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {/* The name stays for screen readers when the phone bar hides the text (AppBar.css). */}
      <Button variant="secondary" icon="eye" ariaLabel="Viewers" haspopup="dialog" expanded={open} onClick={() => setOpen(true)}>
        Viewers
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Viewers"
        description="Who opened your share links. A viewer sees a line that the visit is recorded."
        actions={[{ label: 'Close', variant: 'secondary', onClick: () => setOpen(false) }]}
      >
        {open && <ViewersBody draftId={draftId} />}
      </Dialog>
    </>
  )
}

// Mounted while the dialog is open, so every opening starts with a fresh read.
function ViewersBody({ draftId }) {
  const ask = useConfirm()
  const toast = useToast()
  // status: 'loading', 'ready' (data is the answer) or 'error'. `attempt` counts the reads, so a retry reads again.
  const [view, setView] = useState({ status: 'loading', data: EMPTY, recording: 'unknown' })
  const [attempt, setAttempt] = useState(0)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    let current = true
    Promise.all([draftsApi.shareViews(draftId), adminApi.flags().catch(() => null)]).then(
      ([data, flags]) => current && setView({ status: 'ready', data, recording: recordingOf(flags) }),
      (err) => {
        console.error('Viewers error:', err)
        if (current) setView({ status: 'error', data: EMPTY, recording: 'unknown' })
      }
    )
    return () => {
      current = false
    }
  }, [draftId, attempt])

  const retry = () => {
    setView({ status: 'loading', data: EMPTY, recording: 'unknown' })
    setAttempt((count) => count + 1)
  }

  const clear = async () => {
    const ok = await ask({
      title: 'Clear the viewers?',
      body: 'The list of who opened your share links and the totals are removed. New opens are counted from now on.',
      confirmLabel: 'Clear viewers',
      tone: 'danger'
    })
    if (!ok) return
    setClearing(true)
    try {
      await draftsApi.clearShareViews(draftId)
      setView((current) => ({ ...current, status: 'ready', data: EMPTY }))
      toast({ message: 'Viewers cleared.', tone: 'success' })
    } catch (err) {
      console.error('Clear viewers error:', err)
      toast({ message: err.message || 'Could not clear the viewers.', tone: 'danger' })
    } finally {
      setClearing(false)
    }
  }

  const { status, data, recording } = view
  return (
    <div className="viewers" dir="ltr">
      {status === 'loading' && <Skeleton lines={3} />}
      {status === 'error' && (
        <Banner tone="danger" role="alert" actions={<Button variant="secondary" size="sm" icon="sync" onClick={retry}>Try again</Button>}>
          Could not load the viewers.
        </Banner>
      )}
      {status === 'ready' && recording === 'off' && (
        <Banner tone="info" role="none">
          Recording is off, so new opens are not recorded. The share_views flag turns it on; the admin page has no switch for it yet.
        </Banner>
      )}
      {status === 'ready' && <Viewers data={data} recording={recording} />}
      {status === 'ready' && (
        <div className="viewers__foot">
          <Button
            variant="danger-quiet"
            size="sm"
            icon="trash"
            onClick={clear}
            loading={clearing}
            disabledReason={data.viewers.length > 0 ? undefined : 'No views to clear'}
          >
            Clear
          </Button>
        </div>
      )}
    </div>
  )
}

function Viewers({ data, recording }) {
  if (data.viewers.length === 0) {
    // With recording on, an empty list means nobody has opened a link. Otherwise nothing is recorded, so say that instead.
    return recording === 'on' ? (
      <EmptyState title="No one has opened a share link yet" description="Each open shows here once it is recorded." />
    ) : (
      <EmptyState title="No recorded opens" description="Opens are recorded only while the share-view log is on." />
    )
  }
  const people = data.viewers.filter((viewer) => viewer.kind !== 'app')
  const apps = data.viewers.filter((viewer) => viewer.kind === 'app')
  return (
    <>
      <p className="viewers__totals">
        {plural(data.total_views, 'view')} · {plural(data.unique_viewers, 'viewer')}
      </p>
      {people.length > 0 ? (
        <ul className="viewers__list">
          {people.map((viewer, index) => (
            <PersonRow key={`${viewer.kind}-${viewer.link_ref}-${index}`} viewer={viewer} />
          ))}
        </ul>
      ) : (
        <p className="viewers__none">No people have opened a share link yet.</p>
      )}
      {apps.length > 0 && (
        <details className="viewers__apps">
          <summary>Apps and bots ({apps.length})</summary>
          <ul className="viewers__list">
            {apps.map((viewer, index) => (
              <AppRow key={`app-${viewer.link_ref}-${index}`} viewer={viewer} />
            ))}
          </ul>
          <p className="viewers__note">Listed here, not counted in the totals.</p>
        </details>
      )}
    </>
  )
}

// A signed-in viewer: the GitHub avatar and name. The IP is never shown for them.
function PersonRow({ viewer }) {
  const seen = <time dateTime={viewer.last_seen_at}>{agoText(viewer.last_seen_at)}</time>
  if (viewer.kind === 'user') {
    return (
      <li className="viewer">
        {viewer.avatar_url ? (
          <img className="viewer__avatar" src={viewer.avatar_url} alt="" width="32" height="32" loading="lazy" />
        ) : (
          <span className="viewer__avatar viewer__avatar--blank" aria-hidden="true" />
        )}
        <div className="viewer__body">
          <p className="viewer__name" dir="auto">{viewer.name}</p>
          <Meta items={[<span dir="ltr" key="login">@{viewer.login}</span>, plural(viewer.views, 'view'), deviceName(viewer.device), countryName(viewer.country), seen]} />
        </div>
      </li>
    )
  }
  // An anonymous viewer: a country, a device and the network prefix (/24 or /48), never the raw IP.
  return (
    <li className="viewer">
      <span className="viewer__avatar viewer__avatar--blank" aria-hidden="true" />
      <div className="viewer__body">
        <p className="viewer__name">Anonymous viewer</p>
        <Meta items={[countryName(viewer.country), deviceName(viewer.device), plural(viewer.views, 'view'), seen]} />
        <p className="viewer__meta">
          IP prefix <span dir="ltr">{viewer.ip_prefix ?? 'unknown'}</span>
        </p>
      </div>
    </li>
  )
}

// A robot or AI app: its user agent summary, shown in the collapsed section.
function AppRow({ viewer }) {
  return (
    <li className="viewer">
      <div className="viewer__body">
        <p className="viewer__name" dir="auto">{viewer.name}</p>
        <Meta items={[countryName(viewer.country), plural(viewer.views, 'view'), <time key="seen" dateTime={viewer.last_seen_at}>{agoText(viewer.last_seen_at)}</time>]} />
      </div>
    </li>
  )
}
