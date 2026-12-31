import { useState, useEffect, useEffectEvent, useCallback, useRef, useSyncExternalStore } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { draftsApi, authApi } from '../utils/api'
import { useDraftLive, updatedLabel } from '../utils/useDraftLive'
import { useViewAs, viewAsReason } from '../utils/viewAs'
import ViewAsLock from '../components/ViewAsLock'
import { uploadsPending } from '../utils/pendingUploads'
import { normalizeImages } from '../utils/images'
import { set as storeSet, del as idbDel, get as idbGet } from 'idb-keyval'
import ThreadComposer from '../components/ThreadComposer'
import LiveStatus from '../components/LiveStatus'
import ShareLinkButton from '../components/ShareLinkButton'
import ShareViewersPanel from '../components/ShareViewersPanel'
import ExportOptions from '../components/ExportOptions'
import HistoryPanel from '../components/HistoryPanel'
import { xLength } from '../utils/xLength.js'
import { useToast } from '../ui/Toast'
import { useConfirm } from '../ui/Dialog'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import IconButton from '../ui/IconButton'
import Input from '../ui/Input'
import { idsFromTheirs, mergeDraftEdits } from '../utils/draftMerge'
import PageHeader from '../ui/PageHeader'
import Stack from '../ui/Stack'
import BrandLink from '../ui/BrandLink'
import Page from '../ui/Page'
import Skeleton from '../ui/Skeleton'
import UnlockDraft from '../components/UnlockDraft'
import LockDraftButton from '../components/LockDraftButton'
import { ModeBody } from '../components/MarkView'
import MarkToolbar from '../components/MarkToolbar'
import MarkActions from '../components/MarkActions'
import MarkGo from '../components/MarkGo'
import { hasMarkHooks } from '../utils/currentUser'
import { useMarkMode } from '../utils/useMarkMode'
import { MarksProvider } from '../utils/marksContext'
import RuleCheck from '../components/RuleCheck'
import LockNotice from '../components/LockNotice'
import { useXEnabled } from '../components/LoginPage'
import { getUnlocked, subscribe as onKeyChange } from '../utils/privateKeySession'
import { isLockedDraft, LockedDraftContext, openLockedDraft, sealChanges } from '../utils/lockedDrafts'
import { forgetOpenedImages } from '../utils/lockedImages'
import { forgetUploads } from '../utils/imageFiles'
import { screenStateOf } from '../utils/editorScreen'
import { restoreSwapText } from '../utils/restoreText'
import { isTweetUrl } from '../../server/tweet-url.js'

// A post saved before ids were required has none. An object without a string id gets a new one, so
// the next save is accepted. Anything else is returned as it is, so the server still refuses it.
const withPostId = post =>
  post !== null && typeof post === 'object' && !Array.isArray(post) && typeof post.id !== 'string'
    ? { ...post, id: crypto.randomUUID() }
    : post

// The draft as the editor holds it: images normalized for backward compatibility.
const normalizeDraft = data => ({
  ...data,
  posts: data.posts?.map(post => ({
    ...withPostId(post),
    images: normalizeImages(post.images || [])
  })) || []
})

function postsForSave(posts) {
  return posts.map(post => {
    const { embeddedTweet, ...fields } = post
    return embeddedTweet === null || embeddedTweet === undefined || isTweetUrl(embeddedTweet) ? post : fields
  })
}

// My text from a conflict, kept in this browser until I copy it or keep mine. The `draft-` prefix means sign-out clears it.
const mineKeyOf = id => `draft-${id}-mine`

// The kept text, or null. Never throws: a blocked IndexedDB must not block the editor.
const readKeptText = async id => {
  try {
    const kept = await idbGet(mineKeyOf(id))
    return typeof kept === 'string' ? kept : null
  } catch {
    return null
  }
}

// The text the user wrote, one post per paragraph, for copying after a conflict.
const plainText = draft => [draft.title, ...draft.posts.map(post => post.text)].filter(Boolean).join('\n\n')

// Viewing as shows counts only (#385): the server refuses the draft, so the editor is not mounted and none is asked for.
// #719: the publish dialog names the posts over 280 (X shows them with Show more; only Premium accounts can post them).
function overLimitNote(posts) {
  const numbers = (Array.isArray(posts) ? posts : []).flatMap((post, i) => (xLength(post?.text || '') > 280 ? [i + 1] : []))
  return numbers.length ? ` Over 280 (X shows Show more; only Premium accounts can post it): post ${numbers.join(', ')}.` : ''
}

export default function DraftEditor({ user }) {
  const { id } = useParams()
  if (useViewAs()) {
    return (
      <Page width="narrow">
        <PageHeader title="Private draft" />
        <Stack gap={4}>
          <ViewAsLock />
          <div><Button variant="secondary" to="/" icon="back" mirror>Back</Button></div>
        </Stack>
      </Page>
    )
  }
  // Keyed by the draft: moving to another draft starts a new editor, so nothing of one draft (a locked one's text) stays.
  return <DraftEditorBody key={id} user={user} />
}

// This browser's copy of a draft, for a load that failed (#917). Nothing while viewing as a user, for a locked draft or with no copy.
async function readCachedDraft(id, viewAs) {
  if (viewAs) return null
  const cached = await idbGet(`draft-${id}`).catch(() => undefined)
  // A copy with no whole-number version would save with no If-Match, so it is no copy.
  return cached && !isLockedDraft(cached) && Number.isInteger(cached.version) ? cached : null
}

function DraftEditorBody({ user }) {
  const viewAs = useViewAs()
  const reason = viewAsReason(viewAs)
  // While viewing as a user nothing of theirs is written to this browser (#291): no cache, no kept text, no autosave.
  // A locked draft (#398) is never written to this browser either: its plain text lives only in this page's memory.
  const lockedRef = useRef(false)
  const idbSet = useCallback((key, value) => (viewAs || lockedRef.current ? Promise.resolve() : storeSet(key, value)), [viewAs])
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const ask = useConfirm()

  const [draft, setDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // True when the load failed and the editor shows this browser's copy of the draft (#917).
  const [fromCache, setFromCache] = useState(false)
  const [saving, setSaving] = useState(false)
  const [synced, setSynced] = useState(true)
  // True after a save gets 401: the session ended. The text stays in the editor for the user to copy.
  const [signedOut, setSignedOut] = useState(false)
  const [refusedMessage, setRefusedMessage] = useState(null) // the server's reason for a save it refused with 400 (#939)
  // Set after a save gets 412: another app changed the draft. { version, theirs } until the user chooses.
  const [conflict, setConflict] = useState(null)
  // After "Show their changes": my text, for copying.
  const [copyText, setCopyText] = useState(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  // #400: true while a lock or unlock runs: the editor takes no edit, since the reload after it replaces the draft.
  const [swapping, setSwapping] = useState(false)
  const swappingRef = useRef(false)
  const setSwap = busy => {
    swappingRef.current = busy
    setSwapping(busy)
  }
  // A locked draft (#398): the sealed draft as the server sent it, until the key opens it. `sealsRef` holds the ciphertext the
  // server has, with what it opens to, so a save seals only the posts that changed. The unlocked key, from this tab's memory.
  const [sealedDraft, setSealedDraft] = useState(null)
  const sealsRef = useRef(null)
  const unlocked = useSyncExternalStore(onKeyChange, getUnlocked)

  const saveTimeoutRef = useRef(null)
  const lastSavedRef = useRef(null)
  // True once the server has answered a load in this editor: a later failed reload (after a lock or unlock) never reopens the older copy (#917).
  const loadedRef = useRef(false)
  // The version the editor last read or saved. Every save sends it as If-Match.
  const versionRef = useRef(undefined)
  // Mirrors `conflict`, so a save started in the same tick sees it at once. No save runs while it is set.
  const conflictRef = useRef(false)
  // The copy box's text (null when closed). A ref too, so the unload guard and saves read it at once.
  const copyTextRef = useRef(null)
  const setCopy = text => {
    copyTextRef.current = text
    setCopyText(text)
  }
  // The text to keep for me: the copy box's text (if still open) followed by the current text, not replacing it.
  const keptFor = current => {
    const previous = copyTextRef.current
    return previous && previous !== current ? `${previous}\n\n---\n\n${current}` : current
  }
  // #474: a 412 where the other app changed other posts is merged, then saved once. Counts the merges, so a save queued
  // before one (it holds text from before the merge) never runs after it. The flag is set until the merged save works:
  // a 412 of that save shows the banner, never a second merge.
  const mergeEpochRef = useRef(0)
  const mergedPendingRef = useRef(false)
  const [mergeNoteAt, setMergeNoteAt] = useState(null)
  const mergeRef = useRef(null)
  // Saves run one at a time, so a save never sends the version an earlier save of this editor just replaced.
  const saveChainRef = useRef(Promise.resolve())
  // Saves in flight (the live check waits for none). The draft as last rendered (the live check compares it).
  const savingCountRef = useRef(0)
  const draftRef = useRef(null)
  useEffect(() => {
    draftRef.current = draft
  })
  // Live updates (#363): the posts another app changed, highlighted for a moment, and when they arrived.
  const [highlighted, setHighlighted] = useState([])
  const [updatedAt, setUpdatedAt] = useState(null)
  const [clock, setClock] = useState(() => Date.now())

  // On a failed load: 401 and 404 delete this browser's copy; any other failure (offline, 5xx) opens it with a banner.
  const openCachedCopy = async err => {
    if (err.status === 401 || err.status === 404) {
      await idbDel(`draft-${id}`).catch(() => {})
      return false
    }
    const cached = loadedRef.current ? null : await readCachedDraft(id, viewAs)
    if (!cached) return false
    const copy = normalizeDraft(cached)
    setDraft(copy)
    // The copy may hold edits a failed save left here, so it counts as unsaved: no live check replaces it, and the next save
    // sends its version as If-Match (a changed draft gets the conflict banner, never a silent overwrite).
    lastSavedRef.current = null
    versionRef.current = cached.version
    setFromCache(true)
    // My text kept from an earlier conflict still shows, as on a normal load.
    const kept = await readKeptText(id)
    if (kept !== null && kept !== plainText(copy)) setCopy(kept)
    return true
  }

  const loadDraft = async () => {
    try {
      setLoading(true)
      setError(null)
      setFromCache(false)

      // The server returns a draft only to its owner: 401 when signed out, 404 for anyone else.
      const data = await draftsApi.get(id)
      loadedRef.current = true
      lockedRef.current = isLockedDraft(data)
      if (lockedRef.current) {
        // A copy kept from before the draft was locked must not stay in this browser.
        await Promise.all([idbDel(`draft-${id}`), idbDel(mineKeyOf(id))]).catch(() => {})
        setDraft(null)
        setSealedDraft(data)
        return
      }

      const normalizedData = normalizeDraft(data)

      setDraft(normalizedData)
      lastSavedRef.current = JSON.stringify(normalizedData)
      versionRef.current = data.version

      // Save to IndexedDB for offline access
      await idbSet(`draft-${id}`, data)

      // My text from an earlier conflict, kept in this browser: show it to copy, unless it is the server's text.
      const kept = await readKeptText(id)
      if (kept !== null && kept !== plainText(normalizedData)) {
        setCopy(kept)
      }
    } catch (err) {
      console.error('Error loading draft:', err)
      // A copy kept in this browser must never show for a draft the server refuses; any other failure opens it (#917).
      if (await openCachedCopy(err)) return
      setError({ status: err.status, message: err.message || 'Failed to load draft' })
    } finally {
      setLoading(false)
    }
  }

  const loadCurrentDraft = useEffectEvent(loadDraft)
  useEffect(() => {
    loadCurrentDraft()
  }, [id, user])
  // The opened image files of a locked draft (#398) and files waiting for a retry are freed when the editor closes.
  useEffect(() => forgetOpenedImages, [])
  useEffect(() => forgetUploads, [id])

  // A locked draft opens once the key is unlocked (now or later, from the unlock screen). A value that does not open shows
  // an error: the editor never shows ciphertext or half a draft.
  useEffect(() => {
    if (!sealedDraft || !unlocked) return undefined
    let live = true
    openLockedDraft(sealedDraft, unlocked.privateKey).then(
      ({ draft: opened, seals }) => {
        if (!live) return
        const normalized = normalizeDraft(opened)
        sealsRef.current = seals
        lastSavedRef.current = JSON.stringify(normalized)
        versionRef.current = sealedDraft.version
        setSealedDraft(null)
        setDraft(normalized)
      },
      () => live && setError({ message: 'This draft does not open with your key. Nothing was changed.' })
    )
    return () => { live = false }
  }, [sealedDraft, unlocked])

  // A locked draft from the server (a 412 answer, a live update), opened with the key; null when it does not open.
  const openIncoming = async raw => {
    const key = getUnlocked()
    if (!lockedRef.current || !raw || !key) return null
    try {
      return await openLockedDraft(raw, key.privateKey)
    } catch {
      return null
    }
  }

  // The merge of #474: my copy and the other app's copy changed different posts. Returns false when they did not
  // (the banner shows then). On true the merged draft is in the editor and the next autosave sends it, with their version.
  const mergeAfter412 = err => {
    // Published in another app (#911): no merge, no conflict and no browser copy; the editor turns read-only.
    if (err.draft?.is_published) {
      setRefusedMessage(PUBLISHED_TEXT)
      return true
    }
    const version = err.version ?? err.draft?.version
    const mine = draftRef.current
    // An upload in flight writes its result from the draft it started with: a merge now would be undone by it (the banner shows).
    if (uploadsPending() || mergedPendingRef.current || !mine || !err.draft || !Number.isInteger(version) || !(version > versionRef.current)) return false
    const base = JSON.parse(lastSavedRef.current)
    const theirs = normalizeDraft(err.draft)
    const merged = mergeDraftEdits(base, mine, theirs)
    if (!merged) return false
    mergeEpochRef.current += 1
    versionRef.current = version
    if (err.seals) sealsRef.current = err.seals
    lastSavedRef.current = JSON.stringify(theirs)
    const changesToSave = JSON.stringify(merged) !== lastSavedRef.current
    mergedPendingRef.current = changesToSave
    // My text stays in this browser until the merged save works.
    if (changesToSave) idbSet(mineKeyOf(id), keptFor(plainText(mine))).catch(() => {})
    setDraft(merged)
    idbSet(`draft-${id}`, err.draft).catch(() => {})
    setHighlighted(idsFromTheirs(base, theirs, merged))
    setMergeNoteAt(Date.now())
    if (!changesToSave) setSynced(true)
    return true
  }

  useEffect(() => {
    mergeRef.current = mergeAfter412
  })

  const saveDraft = useCallback(
    async (draftToSave, immediate = false, keepalive = false) => {
      // No save while another app's change is waiting for the user's choice.
      if (!user || viewAs || conflictRef.current || draftRef.current?.is_published) return false

      const epochAtCall = mergeEpochRef.current
      const enqueue = fn => {
        const run = saveChainRef.current.then(fn)
        saveChainRef.current = run.catch(() => {})
        return run
      }

      const saveFn = async () => {
        // A save queued before a conflict must not send anything once the conflict is open.
        if (conflictRef.current) return false
        if (epochAtCall !== mergeEpochRef.current) return false
        savingCountRef.current += 1
        try {
          setSaving(true)
          setSynced(false)

          // A locked draft: only the posts that changed are sealed again, to the key unlocked in this tab (#398).
          const sealedSave = lockedRef.current
            ? await sealChanges({ draftId: draftToSave.id, publicJwk: getUnlocked()?.publicJwk, draft: draftToSave, seals: sealsRef.current })
            : null
          const saved = await draftsApi.update(
            id,
            sealedSave ? sealedSave.body : { title: draftToSave.title, posts: postsForSave(draftToSave.posts) },
            versionRef.current,
            { keepalive }
          )
          versionRef.current = saved?.version ?? versionRef.current
          if (sealedSave) sealsRef.current = sealedSave.seals
          mergedPendingRef.current = false

          lastSavedRef.current = JSON.stringify(draftToSave)
          setSynced(true)
          setSignedOut(false)
          setRefusedMessage(null)

          // Update IndexedDB. A kept copy of my text goes once the copy box is closed.
          if (copyTextRef.current === null) await idbDel(mineKeyOf(id)).catch(() => {})
          await idbSet(`draft-${id}`, { ...draftToSave, version: versionRef.current })
          return true
        } catch (err) {
          // A code or a short message only: a 412 error carries the draft, which is plain text once a locked draft is opened.
          console.error('Save error:', errorCodeOf(err))
          if (err.status === 412) {
            // A locked draft's current state comes sealed: open it, or leave it out (the banner then offers Keep mine only).
            if (lockedRef.current) {
              const opened = await openIncoming(err.draft)
              err.draft = opened?.draft
              err.seals = opened?.seals
            }
            // Nothing was written. Another app changed other posts: merge and save once (#474).
            if (mergeRef.current?.(err)) return false
            mergedPendingRef.current = false
            // Otherwise stop saving and let the user choose (see the banner).
            conflictRef.current = true
            setConflict({ version: err.version ?? err.draft?.version, theirs: err.draft, seals: err.seals })
            idbSet(mineKeyOf(id), keptFor(plainText(draftToSave))).catch(() => {})
            setSynced(true)
            return false
          }
          // Still save to IndexedDB even if server fails, except when signed out (sign-out clears this cache)
          if (err.status === 401) setSignedOut(true)
          else {
            setRefusedMessage(prev => refusalOf(err) ?? prev)
            await keepCopyAfter(err, () => idbSet(`draft-${id}`, { ...draftToSave, version: versionRef.current }))
          }
          return false
        } finally {
          savingCountRef.current -= 1
          setSaving(false)
        }
      }

      if (immediate) {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current)
        }
        return enqueue(saveFn)
      } else {
        // Debounce
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current)
        }
        saveTimeoutRef.current = setTimeout(() => enqueue(saveFn), 1000)
      }
    },
    [id, user, viewAs, idbSet]
  )

  useEffect(() => {
    if (mergeNoteAt === null) return undefined
    const timer = setTimeout(() => setMergeNoteAt(null), 6000)
    return () => clearTimeout(timer)
  }, [mergeNoteAt])

  useEffect(() => {
    if (!draft) return

    // While a conflict is open, keep my text in this browser, so leaving or reloading keeps it.
    if (conflictRef.current) idbSet(mineKeyOf(id), keptFor(plainText(draft))).catch(() => {})

    // Auto-save on changes
    const currentState = JSON.stringify(draft)
    if (currentState !== lastSavedRef.current) {
      saveDraft(draft, false)
    }
  }, [draft, saveDraft, id, conflict, idbSet])

  useEffect(() => {
    // Save before unload, but only real unsaved edits: an untouched draft must not overwrite a newer version.
    const handleBeforeUnload = event => {
      // While a conflict waits for the user's choice nothing is saved, so ask before the page closes.
      if (conflictRef.current) {
        event.preventDefault()
        event.returnValue = ''
        return
      }
      // The copy box holds my text: ask, and still save any unsaved edits below.
      if (copyTextRef.current !== null) {
        event.preventDefault()
        event.returnValue = ''
      }
      if (draft && JSON.stringify(draft) !== lastSavedRef.current) {
        // Unsaved edits: ask before the page closes. The save below may be refused (412) or not finish.
        event.preventDefault()
        event.returnValue = ''
        saveDraft(draft, true, true)
      }
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
      }
    }
  }, [draft, saveDraft])

  // Another app changed the draft (#363): show it without a reload, and highlight the posts whose text changed.
  const showNewer = (incoming, seals) => {
    // Never move back to an older version than the one the editor holds.
    if (!(incoming.version > versionRef.current)) return
    // A locked draft is opened first (async): an edit typed meanwhile wins, and the next check brings the change again.
    if (seals && JSON.stringify(draftRef.current) !== lastSavedRef.current) return
    if (seals) sealsRef.current = seals
    const next = normalizeDraft(incoming)
    const before = new Map((draftRef.current?.posts || []).map(post => [post.id, post.text]))
    const changedIds = next.posts.filter(post => before.get(post.id) !== post.text).map(post => post.id)
    versionRef.current = incoming.version
    lastSavedRef.current = JSON.stringify(next)
    setDraft(next)
    idbSet(`draft-${id}`, incoming).catch(() => {})
    setHighlighted(changedIds)
    setUpdatedAt(Date.now())
    setClock(Date.now())
  }

  // #400: an answer in the other format (locked or unlocked in another tab, or this tab's swap answer was lost) reloads the
  // editor instead of showing it. An answer that lands during a swap is dropped by canCheck, which useDraftLive asks again.
  const takeNewer = incoming => {
    if (isLockedDraft(incoming) !== lockedRef.current) return loadDraft()
    return lockedRef.current ? openIncoming(incoming).then(opened => opened && showNewer(opened.draft, opened.seals)) : showNewer(incoming)
  }

  // Checks for newer versions only while the page is visible, nothing is unsaved, and no save is in flight.
  const live = useDraftLive(id, {
    enabled: Boolean(draft) && Boolean(user) && !conflict && !loading,
    canCheck: () =>
      !swappingRef.current &&
      savingCountRef.current === 0 &&
      !conflictRef.current &&
      !uploadsPending() &&
      draft !== null &&
      JSON.stringify(draft) === lastSavedRef.current,
    getVersion: () => versionRef.current,
    onNewer: takeNewer,
    signedOut,
    onSignedOut: () => setSignedOut(true)
  })

  // The highlight lasts 1.5 s; the "Updated ..." line is refreshed every 30 s.
  useEffect(() => {
    if (highlighted.length === 0) return undefined
    const timer = setTimeout(() => setHighlighted([]), 1500)
    return () => clearTimeout(timer)
  }, [highlighted])
  useEffect(() => {
    if (updatedAt === null) return undefined
    const timer = setInterval(() => setClock(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [updatedAt])

  // "Show their changes": keep my text for copying, then show the draft the other app saved.
  const showTheirs = () => {
    // #400: no change of the draft while a lock or unlock runs; the reload after it would replace it in the wrong format.
    if (swappingRef.current || !conflict?.theirs || !Number.isInteger(conflict.version)) return
    const kept = keptFor(plainText(draft))
    setCopy(kept)
    const theirs = normalizeDraft(conflict.theirs)
    versionRef.current = conflict.version
    if (conflict.seals) sealsRef.current = conflict.seals
    lastSavedRef.current = JSON.stringify(theirs)
    setDraft(theirs)
    conflictRef.current = false
    setConflict(null)
    idbSet(`draft-${id}`, theirs).catch(() => {})
    idbSet(mineKeyOf(id), kept).catch(() => {})
  }

  // "Keep mine": save my text as a new version on top of theirs.
  const keepMine = () => {
    if (swappingRef.current || !Number.isInteger(conflict?.version)) return
    versionRef.current = conflict.version
    // The server holds their ciphertext now: posts equal to theirs keep it.
    if (conflict.seals) sealsRef.current = conflict.seals
    conflictRef.current = false
    setConflict(null)
    saveDraft(draft, true)
  }

  // Back link: while a conflict or the copy box holds text that is not saved, ask before leaving.
  const handleBack = async event => {
    if (!conflict && copyText === null) return
    event.preventDefault()
    const confirmed = await ask({
      title: 'Leave this draft?',
      body: leaveText(isLockedDraft(draftRef.current)),
      confirmLabel: 'Leave',
      tone: 'danger'
    })
    if (confirmed) navigate('/')
  }

  const copyMyText = async () => {
    try {
      await navigator.clipboard.writeText(copyText)
      toast({ message: 'Copied', tone: 'success' })
    } catch {
      toast({ message: 'Could not copy. Select the text and copy it.', tone: 'danger' })
    }
  }

  // History (H9): save what is typed first, so the list and the compare see it.
  const openHistory = async () => {
    if (draftRef.current && JSON.stringify(draftRef.current) !== lastSavedRef.current) await saveDraft(draftRef.current, true)
    setHistoryOpen(true)
  }

  // Restore a revision with the version the editor holds. On 412 the existing conflict banner shows. Returns 'conflict' or 'restored'.
  const restoreRevision = async seq => {
    if (swappingRef.current) throw new Error(restoreSwapText())
    // An upload in flight writes its result from the draft it started with, which would undo the restore (like a merge).
    if (uploadsPending()) throw new Error('An image is still uploading. Wait for it to finish, then try again.')
    if (JSON.stringify(draftRef.current) !== lastSavedRef.current && !(await saveDraft(draftRef.current, true))) {
      throw new Error('Your latest edits could not be saved, so nothing was restored. Try again.')
    }
    try {
      const answer = await draftsApi.restoreRevision(id, seq, versionRef.current)
      // A locked draft comes back sealed (#398): it is opened here, and its ciphertext is what the next save compares with.
      const opened = lockedRef.current ? await openIncoming(answer.draft) : null
      if (lockedRef.current && !opened) throw new Error('The version was restored, but it does not open with your key. Reload the page.')
      if (opened) sealsRef.current = opened.seals
      const restored = normalizeDraft(opened ? opened.draft : answer.draft)
      versionRef.current = answer.draft.version
      lastSavedRef.current = JSON.stringify(restored)
      setDraft(restored)
      idbSet(`draft-${id}`, answer.draft).catch(() => {})
      const missing = answer.images_not_restored
      if (missing > 0) toast({ message: `${missing} ${missing === 1 ? 'image' : 'images'} could not be restored` })
      return 'restored'
    } catch (err) {
      if (err.status !== 412) throw err
      const theirs = lockedRef.current ? await openIncoming(err.draft) : { draft: err.draft }
      conflictRef.current = true
      setConflict({ version: err.version ?? err.draft?.version, theirs: theirs?.draft, seals: theirs?.seals })
      setHistoryOpen(false)
      return 'conflict'
    }
  }

  // History of a locked draft (#398): the server sends sealed states (and no diff), opened here with this draft's id and the key.
  const openRevisionState = useCallback(
    async state => (await openLockedDraft({ ...state, id: draftRef.current.id }, getUnlocked()?.privateKey)).draft,
    []
  )

  const handleTitleChange = (newTitle) => {
    setDraft({ ...draft, title: newTitle })
  }

  const handlePostsChange = (newPosts) => {
    setDraft({ ...draft, posts: newPosts })
  }

  // A change to one post from Mark mode, where the writer's own images go on a post (#1169).
  const changePost = (postId, update) => {
    if (swappingRef.current) return
    setDraft((now) => ({ ...now, posts: now.posts.map((post) => (post.id === postId ? { ...post, ...update(post) } : post)) }))
  }

  // #400: before a lock or unlock, the pending edits are saved (no autosave waits), so the swap reads the newest version.
  const flushForSwap = async () => {
    if (conflictRef.current) return 'conflict' // the banner's choice comes first: no save runs while it is open
    clearTimeout(saveTimeoutRef.current)
    await saveChainRef.current // a save in flight lands first, so the comparison below sees what the server has
    return lastSavedRef.current === JSON.stringify(draftRef.current) || saveDraft(draftRef.current, true)
  }

  const handlePublish = async () => {
    if (swappingRef.current) return
    const confirmed = await ask({
      title: 'Publish this draft?',
      body: 'Mark this draft as published? This will delete all uploaded images and move the draft to your Published list. Nothing is posted to X.' + overLimitNote(draftRef.current?.posts),
      confirmLabel: 'Publish',
      tone: 'primary'
    })

    if (!confirmed) return

    try {
      setSaving(true)

      // Publish reads the saved posts on the server, so flush the pending autosave first. The draft is read after
      // the confirmation: a live update made while the dialog was open must not be overwritten (#363).
      const saved = await saveDraft(draftRef.current, true)
      if (!saved) throw new Error('Could not save your latest edits. Try again.')

      // The server deletes the draft's images, clears them from posts and marks it published.
      // It sends the version on screen as If-Match: a draft changed in another app is refused, and the banner shows.
      const { images_not_deleted: imagesStayed } = await draftsApi.publish(id, versionRef.current)

      toast(imagesStayed
        ? { message: 'Draft published. Some image files could not be deleted and may stay in storage.' }
        : { message: 'Draft published successfully!', tone: 'success' })
      navigate('/')
    } catch (err) {
      if (err.status === 412) {
        // Nothing was published. Show the existing conflict banner (as a refused save does).
        if (lockedRef.current) {
          const opened = await openIncoming(err.draft)
          err.draft = opened?.draft
          err.seals = opened?.seals
        }
        mergedPendingRef.current = false
        conflictRef.current = true
        setConflict({ version: err.version ?? err.draft?.version, theirs: err.draft, seals: err.seals })
        idbSet(mineKeyOf(id), keptFor(plainText(draftRef.current))).catch(() => {})
        setSynced(true)
        toast({ message: 'Not published: the draft changed in another app. Choose which version to keep.' })
        return
      }
      console.error('Publish error:', errorCodeOf(err))
      toast({ message: 'Failed to publish: ' + err.message, tone: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const published = Boolean(draft) && publishedOf(draft, refusedMessage)
  const screen = screenStateOf({ loading, error, sealedDraft, draft, conflict, published, signedOut })
  const marks = useMarkMode({ user, viewAs, draft, published, fromCache, conflict, flush: flushForSwap, onFail: () => toast({ message: 'Your edits could not be saved. Try again.', tone: 'danger' }) })

  if (screen === 'loading') {
    return (
      <Page width="narrow">
        <Skeleton lines={4} />
      </Page>
    )
  }

  if (screen === 'load-error') {
    return error ? <LoadError error={error} /> : (
      <LoadScreen
        title="Draft Not Found"
        action={<Button variant="primary" to="/">Back to Home</Button>}
      />
    )
  }

  if (screen === 'locked') return lockedGate(unlocked)

  // A copy opened with no session (the session check failed too) is read-only: nothing could save an edit (#917).
  const frozen = frozenOf(viewAs, swapping, fromCache, user, published)
  const titleOff = [frozen, marks.markMode].some(Boolean)
  const saveStatus = saveStatusOf(notSavedOf(signedOut, conflict, refusedMessage), !synced || saving)
  const { locked, lockedId } = lockedViewOf(draft)
  const header = headerOf(user, marks.markMode, <Badge tone={saveStatus.tone} live>{saveStatus.text}</Badge>)
  const goOptions = markGoOptions(user, marks.available, [conflict, swapping, refusedMessage, signedOut, uploadsPending()], versionRef)

  const editor = (
    <div className="draft-editor">
      <PageHeader
        sticky
        back={{ to: '/', label: 'Back', onClick: handleBack }}
        titleSlot={
          <h1>
            <Input value={draft.title} onChange={handleTitleChange} disabled={titleOff} ariaLabel="Draft title" placeholder="Untitled Draft" />
          </h1>
        }
        compact={header.compact}
        barStatus={header.barStatus}
        status={
          <>
            {header.status}
            <LiveStatus
              updatedText={updatedAt === null ? null : updatedLabel(clock - updatedAt)}
              paused={live.paused}
              onResume={live.resume}
            />
            <LockNotice show={locked} />
          </>
        }
        below={
          <>
            <MarkToolbar mode={marks} slim={header.slim} />
            <MarkGo draftId={id} active={marks.markMode} />
          </>
        }
        actions={
          <MarkActions active={marks.markMode}>
            <IconButton icon="history" label="History" haspopup="dialog" onClick={openHistory} />
            <ShareLinkButton draftId={id} locked={locked} draft={locked ? draft : null} />
            <ShareViewersPanel draftId={id} user={user} />
            <ExportOptions draft={draft} />
            {!draft.is_published && (
              <Button variant="primary" icon="publish" onClick={handlePublish} disabled={[saving, frozen].some(Boolean)} disabledReason={reason} ariaLabel="Publish">
                Publish
              </Button>
            )}
          </MarkActions>
        }
      />

      <HistoryPanel open={historyOpen} onClose={() => setHistoryOpen(false)} draftId={id} onRestore={restoreRevision} readOnly={published} openState={openRevisionState} />

      <div className="editor-content">
        <div className="main-panel">
          <Stack gap={4}>
            <CachedCopyBanner show={fromCache} readOnly={!user} />
            {signedOut && <SignedOutBanner />}
            <RefusedBanner message={refusedMessage} />

            <ModeBody mode={marks} posts={draft.posts} frozen={frozen} onPostChange={changePost} swapping={swapping} conflict={Boolean(conflict)}
              lockButton={
                <>
                  <RuleCheck draftId={id} posts={draft.posts} locked={locked} off={[viewAs, published, fromCache].some(Boolean)} disabled={swapping} conflict={Boolean(conflict)} flush={flushForSwap} />
                  <LockDraftButton draftId={id} locked={locked} off={Boolean(viewAs)} disabled={published} flush={flushForSwap} onSwapped={loadDraft} onBusy={setSwap} />
                </>
              }>
              <ThreadComposer posts={draft.posts} onPostsChange={handlePostsChange} readOnly={frozen} highlightIds={highlighted} />
            </ModeBody>

            {mergeNoteAt !== null && !conflict && (
              <Banner tone="info">Changes from another app were added. Your edits are kept.</Banner>
            )}

            {conflict && (
              <Banner
                tone="warning"
                role="alert"
                actions={
                  <>
                    <Button variant="secondary" onClick={showTheirs}>
                      Show their changes
                    </Button>
                    <Button variant="primary" onClick={keepMine}>
                      Keep mine
                    </Button>
                  </>
                }
              >
                This draft changed in another app while you were editing. Autosave is paused until you choose.
              </Banner>
            )}

            {copyText !== null && (
              <Banner
                tone="info"
                role="status"
                actions={
                  <>
                    <Button variant="secondary" icon="copy" onClick={copyMyText}>
                      Copy
                    </Button>
                    <Button variant="ghost" onClick={() => {
                      setCopy(null)
                      if (conflictRef.current) idbSet(mineKeyOf(id), plainText(draft)).catch(() => {})
                      else idbDel(mineKeyOf(id)).catch(() => {})
                    }}>
                      Dismiss
                    </Button>
                  </>
                }
              >
                <p>Your text is below. Copy what you need.</p>
                <textarea readOnly rows={8} value={copyText} aria-label="Your text" />
              </Banner>
            )}

            {[!draft.is_published, !marks.markMode].every(Boolean) && (
              <Banner tone="info" role="none">
                Images upload automatically. Changes save as you type.
              </Banner>
            )}

            {draft.is_published && (
              <Banner tone="success" role="none">
                📤 This draft has been published
              </Banner>
            )}
          </Stack>
        </div>
      </div>
    </div>
  )

  return (
    <LockedDraftContext.Provider value={lockedId}>
      <MarksProvider key={goOptions.userId} draftId={id} markerMode={marks} enabled={marks.available} posts={draft.posts} flush={flushForSwap} toast={toast} goOptions={goOptions}>
        {editor}
      </MarksProvider>
    </LockedDraftContext.Provider>
  )
}

const PUBLISHED_TEXT = 'This draft is published. Duplicate it to edit.'

function markGoOptions(user, enabled, blocked, versionRef) {
  return {
    enabled: enabled && hasMarkHooks(user), userId: user?.id,
    allowed: !blocked.some(Boolean), getVersion: () => versionRef.current
  }
}

// The server's reason when it refused a save with 400, else null (#939).
// A 409 is a publish that raced this save (#911).
const refusalOf = err => (err.status === 409 ? PUBLISHED_TEXT : err.status === 400 ? err.message || 'The server refused this save.' : null)

// Published, or published in another app while this tab saved (#911): the editor is read-only from then on.
const publishedOf = (draft, refusedMessage) => Boolean(draft.is_published) || refusedMessage === PUBLISHED_TEXT

// A failed save keeps this text in this browser, except after a 409: the draft is published and the text is not kept (#911).
const keepCopyAfter = (err, keep) => (err.status === 409 ? Promise.resolve() : keep())
const notSavedOf = (signedOut, conflict, refusedMessage) => Boolean(signedOut || conflict || refusedMessage)

function RefusedBanner({ message }) {
  if (message === null) return null
  return (
    <Banner tone="danger" role="alert">
      This change was not saved: {message} Your text is still here.
    </Banner>
  )
}

// The save status word and its tone: the same texts as before, announced when they change.
const saveStatusOf = (notSaved, pending) =>
  notSaved ? { tone: 'danger', text: 'Not saved' } : pending ? { tone: 'warning', text: 'Saving…' } : { tone: 'success', text: 'Saved' }

// Where the save badge and the title go: with the flag `slim_header` on (#1022) the badge is in the bar, and in mark mode the title is too.
const headerOf = (user, markMode, badge) =>
  user?.flags?.slim_header === 'on' ? { slim: true, compact: markMode, barStatus: badge, status: null } : { slim: false, compact: false, barStatus: null, status: badge }

// A locked draft's text is never kept in this browser (#398), so leaving it during a conflict loses the unsaved text.
const leaveText = locked =>
  locked
    ? 'This draft changed in another app and your text is not saved. This draft is locked, so your text is not kept in this browser: copy it before you leave, or it is lost.'
    : 'This draft changed in another app and your text is not saved. Leaving keeps your text in this browser. Open this draft again to copy it.'

// A locked draft (#398): `lockedId` is the context value (its id, the place its image files are sealed for), false otherwise.
function lockedViewOf(draft) {
  const locked = isLockedDraft(draft)
  return { locked, lockedId: locked ? draft.id : false }
}

// The editor takes no edit on a published draft (#911), while viewing as someone, while a lock or unlock runs (#400), or on a copy opened with no session (#917).
const frozenOf = (viewAs, swapping, fromCache, user, published) => [viewAs, swapping, fromCache && !user, published].some(Boolean)

// What a failed save logs: a code or a short message, never the error object (a 412 one carries the draft).
const errorCodeOf = err => err?.status ?? err?.message

// A locked draft (#398) that is not open yet: the unlock screen until the key is unlocked, then a moment while it opens.
const lockedGate = unlocked => (
  unlocked ? <Page width="narrow"><Skeleton lines={4} /></Page> : <UnlockDraft />
)

// The banner after a save or check got 401: GitHub always, and X when the providers answer says x:true (#908).
function SignedOutBanner() {
  const xEnabled = useXEnabled()
  return (
    <Banner
      tone="danger"
      role="alert"
      actions={
        <>
          <Button variant="secondary" onClick={() => authApi.login()}>
            Sign in with GitHub
          </Button>
          {xEnabled === true && (
            <Button variant="secondary" onClick={() => authApi.loginWithX()}>
              Sign in with X
            </Button>
          )}
        </>
      }
    >
      You are signed out. Your text is still here: copy it, then sign in again.
    </Banner>
  )
}

// The note above a draft opened from this browser's copy (#917); read-only when nobody is signed in.
function CachedCopyBanner({ show, readOnly }) {
  if (!show) return null
  return (
    <Banner tone="warning" role="status">
      Could not reach the server. This is this browser&apos;s copy of the draft, from the last time it loaded or saved here.{readOnly ? ' You are not signed in, so you can read it but not change it.' : ''}
    </Banner>
  )
}

// A screen for a draft that did not open: a title, a line, and one action. Signed-out screens have no bar (no sign-out).
function LoadScreen({ title, description, action, signedOut = false }) {
  return (
    <Page width="narrow">
      <Stack gap={4}>
        {signedOut && <BrandLink />}
        <PageHeader title={title} subtitle={description} menu={false} bar={!signedOut} />
        {action}
      </Stack>
    </Page>
  )
}

// The screen for a draft that did not load. Kept out of DraftEditor so the editor's complexity stays within the lint limit.
function LoadError({ error }) {
  if (error.status === 401) {
    return (
      <LoadScreen
        signedOut
        title="Sign in to open this draft"
        description="Drafts are private. Sign in with the account that owns this draft."
        action={<Button variant="primary" onClick={() => authApi.login()}>Sign in with GitHub</Button>}
      />
    )
  }

  if (error.status === 404) {
    return (
      <LoadScreen
        title="Draft not found"
        action={<Button variant="primary" to="/">Back to Home</Button>}
      />
    )
  }

  return (
    <LoadScreen
      title="Error"
      description={error.message}
      action={<Button variant="primary" to="/">Back to Home</Button>}
    />
  )
}
