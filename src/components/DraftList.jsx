import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { draftsApi } from '../utils/api'
import { imageSrcOf } from '../utils/image-src'
import { useToast } from '../ui/Toast'
import { useViewAs, useViewAsReason } from '../utils/viewAs'
import ViewAsLock from './ViewAsLock'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import DeleteButton from '../ui/DeleteButton'
import EmptyState from '../ui/EmptyState'
import IconButton from '../ui/IconButton'
import { List, ListItem } from '../ui/List'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import Tabs from '../ui/Tabs'
import ThreadLibrary from '../ui/ThreadLibrary'

const DELETE_CONFIRM = { title: 'Delete this draft?', body: 'Are you sure you want to delete this draft?', confirmLabel: 'Delete draft' }
const marksBadge = (count) => (Number.isInteger(count) && count > 0 ? <Badge>{count === 1 ? '1 mark' : `${count} marks`}</Badge> : null)
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const clockFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const places = new WeakMap()

function metadata(draft, published) {
  const posts = draft.post_count ?? draft.posts?.length ?? 0
  const stamp = published ? draft.published_at ?? draft.updated_at : draft.updated_at
  const date = new Date(stamp)
  const day = dateFormat.format(date)
  return [
    <bdi key="posts">{draft.locked ? 'Private' : `${posts} ${posts === 1 ? 'post' : 'posts'}`}</bdi>,
    <time key="timestamp" dateTime={stamp} title={timeFormat.format(date)} dir="auto">
      {published ? 'Published' : 'Updated'} {day === dateFormat.format() ? clockFormat.format(date) : day}
    </time>
  ]
}

function previewImage(image, ownerId) {
  const url = typeof image === 'string' ? image : image?.url
  if (typeof url !== 'string') return
  const path = url.startsWith(window.location.origin) ? url.slice(window.location.origin.length) : url
  const file = imageSrcOf(path)?.split('?')[0]
  if (file?.startsWith(`/api/images/${ownerId}/`) && /^\/api\/images\/[0-9a-f-]+\/[0-9a-f-]+\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(file)) return file
}

function resumeDraft(drafts, lastDraft, ownerId, remember) {
  const unlocked = drafts.filter((draft) => !draft.locked)
  const recent = unlocked.find((draft) => draft.id === lastDraft) ?? unlocked[0]
  if (!recent) return
  const first = recent.posts?.[0]
  return {
    title: recent.title || 'Untitled draft',
    excerpt: first?.text?.trim() || 'Start your thread…',
    image: previewImage(first?.images?.[0], ownerId),
    to: `/draft/${recent.id}`,
    onOpen: () => remember(recent.id)
  }
}

function useLibrary(user) {
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    let live = true
    const owned = (rows) => (rows ?? []).filter((draft) => !draft.user_id || draft.user_id === user.id)
    Promise.all([draftsApi.list(false), draftsApi.list(true)])
      .then(([drafts, published]) => {
        if (live) setResult({ drafts: owned(drafts), published: owned(published) })
      })
      .catch((error) => {
        if (live) setResult({ error: error.message || 'Try again.' })
      })
    return () => { live = false }
  }, [user, request])

  const reload = () => {
    if (result?.error) setResult(null)
    setRequest((value) => value + 1)
  }
  return { drafts: [], published: [], loading: !result, ...result, reload }
}

function useLibraryPlace(user, ready, viewing) {
  const [place] = useState(() => viewing ? null : places.get(user))
  const [tab, setTab] = useState(place?.tab ?? 'drafts')
  const target = useRef(null)
  const restored = useRef(false)
  const active = useRef(false)

  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  useLayoutEffect(() => {
    if (!ready || viewing) return
    const start = places.get(user)
    return () => {
      if (places.get(user) === start) places.set(user, { tab, scrollY: window.scrollY, lastDraft: start?.lastDraft })
    }
  }, [ready, tab, user, viewing])

  useLayoutEffect(() => {
    if (!place || !ready || restored.current) return
    restored.current = true
    if (place.tab !== tab) return
    const link = target.current
    if (link && Number.isFinite(place.top)) {
      link.focus({ preventScroll: true })
      const distance = link.getBoundingClientRect().top - place.top
      if (distance) window.scrollBy(0, distance)
    } else {
      if (window.scrollY !== place.scrollY) window.scrollTo(0, place.scrollY)
    }
  }, [place, ready, tab])

  const remember = (id, event) => {
    if (event && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented)) return
    places.set(user, {
      tab, id, scrollY: window.scrollY, top: event?.currentTarget.getBoundingClientRect().top,
      lastDraft: tab === 'drafts' ? id : place?.lastDraft
    })
  }
  return { place, tab, setTab, target, remember, active }
}

export default function DraftList({ user }) {
  const viewAs = useViewAs()
  return user && <Library key={`${user.id}/${viewAs?.user_id ?? ''}`} user={user} viewing={Boolean(viewAs)} />
}

function Library({ user, viewing }) {
  const { drafts, published, loading, error, reload } = useLibrary(user)
  const { tab, setTab, place, target, remember, active } = useLibraryPlace(user, !loading && !error, viewing)
  const [opening, setOpening] = useState(null)
  const navigate = useNavigate()
  const toast = useToast()
  const reason = useViewAsReason()
  const isPublished = tab === 'published'
  const currentList = isPublished ? published : drafts
  const showNewDraft = isPublished || loading || error || drafts.length > 0
  const continuation = isPublished || viewing ? undefined : resumeDraft(drafts, place?.lastDraft, user.id, remember)

  const createDraft = async (source) => {
    if (opening) return
    setOpening(source?.id ?? 'new')
    try {
      const draft = source
        ? await draftsApi.duplicate(source.id)
        : await draftsApi.create({
            title: `Draft ${new Date().toLocaleDateString()}`,
            posts: [{ id: crypto.randomUUID(), text: '', images: [], embeddedTweet: null }]
          })
      if (!active.current) return
      remember(draft.id)
      navigate(`/draft/${draft.id}`)
    } catch (err) {
      if (!active.current) return
      setOpening(null)
      toast({ message: `Failed to ${source ? 'duplicate' : 'create'} draft: ${err.message}`, tone: 'danger' })
    }
  }

  const deleteDraft = async (draft) => {
    try {
      const answer = await draftsApi.remove(draft.id, draft.version)
      if (answer?.images_not_deleted) toast({ message: 'Draft deleted. Some image files could not be deleted and may stay in storage.' })
      reload()
      return true
    } catch (err) {
      if (err.status === 412) {
        reload()
        toast({ message: 'Not deleted: the draft changed in another app. The list shows its latest version.' })
        return false
      }
      toast({ message: 'Failed to delete draft: ' + err.message, tone: 'danger' })
      return false
    }
  }

  const newDraft = (
    <Button variant="primary" icon={showNewDraft ? 'plus' : undefined} ariaLabel="New draft" loading={opening === 'new'} onClick={() => createDraft()} disabledReason={reason}>
      New draft
    </Button>
  )

  return (
    <Page width="default">
      <PageHeader title="Your threads" actions={showNewDraft ? newDraft : null} />
      <Stack gap={4}>
        {viewing && <ViewAsLock />}
        <ThreadLibrary continuation={continuation}>
          <Tabs
            label="Threads"
            tabs={[
              { id: 'drafts', label: 'Drafts', count: drafts.length },
              { id: 'published', label: 'Published', count: published.length }
            ]}
            value={tab}
            onChange={setTab}
          />
          {loading ? (
            <Skeleton variant="row" lines={3} />
          ) : error ? (
            <Banner tone="danger" role="alert" actions={<Button icon="sync" onClick={reload}>Retry</Button>}>
              Could not load your threads: {error}
            </Banner>
          ) : currentList.length === 0 ? (
            isPublished ? <EmptyState title="No published threads yet" /> : <EmptyState title="No drafts yet" action={newDraft} />
          ) : (
            <List>
              {currentList.map((draft) => (
                <ListItem
                  key={draft.id}
                  title={viewing ? 'Private draft' : draft.locked ? 'Locked draft' : draft.title || 'Untitled draft'}
                  to={viewing ? undefined : `/draft/${draft.id}`}
                  linkRef={draft.id === place?.id ? target : undefined}
                  onOpen={(event) => remember(draft.id, event)}
                  badge={!draft.locked && marksBadge(draft.mark_count)}
                  meta={metadata(draft, isPublished)}
                  actions={
                    <>
                      <IconButton
                        icon="duplicate"
                        label="Duplicate draft"
                        loading={opening === draft.id}
                        onClick={() => createDraft(draft)}
                        disabledReason={reason || (draft.locked ? 'Not available for locked drafts yet' : undefined)}
                      />
                      <DeleteButton label="Delete draft" disabledReason={reason} confirm={DELETE_CONFIRM} onConfirm={() => deleteDraft(draft)} />
                    </>
                  }
                />
              ))}
            </List>
          )}
        </ThreadLibrary>
      </Stack>
    </Page>
  )
}
