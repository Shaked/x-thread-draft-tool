import { useState } from 'react'
import Button from '../ui/Button'
import { useConfirm } from '../ui/Dialog'
import { useToast } from '../ui/Toast'
import { getUnlocked } from '../utils/privateKeySession'
import { swapDraft } from '../utils/lockDraft'
import { uploadsPending } from '../utils/pendingUploads'
import './LockDraftButton.css'

// #400: lock or unlock this draft with its whole history, in the page's language (English or Hebrew), like LockNotice.
// The confirm texts are the issue's; the lock text also names the preview database copy that the lock cannot clear.
export const LOCK_SWAP_TEXT = {
  en: {
    lock: 'Lock this draft',
    unlock: 'Unlock this draft',
    lockTitle: 'Lock this draft?',
    lockBody: 'Your browser encrypts this draft and its whole history, images included. AI apps and the app\'s server will no longer be able to read it. Older copies of this draft may stay in our database provider\'s backups for up to 30 days. A test copy of our database made before you lock it may keep an older copy too, with no fixed end date.',
    lockConfirm: 'Lock',
    unlockTitle: 'Unlock this draft?',
    unlockBody: 'AI apps and the app\'s server will be able to read this draft again.',
    unlockConfirm: 'Unlock',
    locked: 'Draft locked.',
    unlocked: 'Draft unlocked.',
    leftoverLock: 'Draft locked. Some readable image copies may remain. Lock or unlock again to clear them.',
    leftoverUnlock: 'Draft unlocked. Some old image copies may remain. Lock or unlock again to clear them.',
    noKey: 'Turn on or unlock private drafts in Settings first. Nothing was changed.',
    notSaved: 'Your latest edits are not saved yet. Nothing was changed. Try again.',
    conflict: 'This draft changed in another app. Choose Keep mine or Show their changes first. Nothing was changed.',
    uploading: 'An image is still uploading. Wait for it to finish, then try again. Nothing was changed.',
    stale: 'This draft changed in another tab or app. Nothing was changed. Try again.',
    refused: 'Nothing was changed. Reload the page and try again.',
    uncertain: 'We could not tell whether this worked. Reload the page and check the draft.'
  },
  he: {
    lock: 'נעילת הטיוטה',
    unlock: 'ביטול נעילת הטיוטה',
    lockTitle: 'לנעול את הטיוטה?',
    lockBody: 'הדפדפן שלכם מצפין את הטיוטה הזאת ואת כל ההיסטוריה שלה, כולל התמונות. אפליקציות AI והשרת של האפליקציה לא יוכלו לקרוא אותה יותר. עותקים ישנים של הטיוטה עשויים להישאר בגיבויים של ספק מסד הנתונים שלנו עד 30 יום. גם עותק בדיקה של מסד הנתונים שלנו שנוצר לפני הנעילה עשוי לשמור עותק ישן, בלי תאריך סיום קבוע.',
    lockConfirm: 'נעילה',
    unlockTitle: 'לבטל את נעילת הטיוטה?',
    unlockBody: 'אפליקציות AI והשרת של האפליקציה יוכלו לקרוא את הטיוטה הזאת שוב.',
    unlockConfirm: 'ביטול נעילה',
    locked: 'הטיוטה ננעלה.',
    unlocked: 'נעילת הטיוטה בוטלה.',
    leftoverLock: 'הטיוטה ננעלה. ייתכן שנשארו עותקים קריאים של תמונות. נעלו או בטלו נעילה שוב כדי לנקות אותם.',
    leftoverUnlock: 'נעילת הטיוטה בוטלה. ייתכן שנשארו עותקים ישנים של תמונות. נעלו או בטלו נעילה שוב כדי לנקות אותם.',
    noKey: 'קודם הפעילו או פתחו את הטיוטות הפרטיות בדף ההגדרות. דבר לא השתנה.',
    notSaved: 'השינויים האחרונים שלכם עוד לא נשמרו. דבר לא השתנה. נסו שוב.',
    conflict: 'הטיוטה השתנתה באפליקציה אחרת. קודם בחרו "Keep mine" או "Show their changes". דבר לא השתנה.',
    uploading: 'תמונה עדיין עולה. חכו שההעלאה תסתיים ונסו שוב. דבר לא השתנה.',
    stale: 'הטיוטה השתנתה בלשונית או באפליקציה אחרת. דבר לא השתנה. נסו שוב.',
    refused: 'דבר לא השתנה. טענו את הדף מחדש ונסו שוב.',
    uncertain: 'לא הצלחנו לדעת אם זה הצליח. טענו את הדף מחדש ובדקו את הטיוטה.'
  }
}

const langOf = () => (typeof document !== 'undefined' && /^he\b/i.test(document.documentElement.lang || '') ? 'he' : 'en')

/** The plain text for a failed swap: never the server's own text. */
function swapErrorText(err, text) {
  if (err?.code === 'UNCERTAIN') return text.uncertain
  return err?.status === 412 ? text.stale : text.refused
}

/**
 * The editor's lock control. `flush()` saves pending edits first (true, or false / 'conflict': nothing is done); `onSwapped()` reloads
 * the editor in the new state. `off`: not shown (viewing as someone). `onBusy(true)` from the confirm until the reload is done,
 * so the editor takes no edit the reload would drop.
 */
export default function LockDraftButton({ draftId, locked, off = false, disabled = false, flush, onSwapped, onBusy = () => {}, lang = langOf() }) {
  const ask = useConfirm()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const text = LOCK_SWAP_TEXT[lang] ?? LOCK_SWAP_TEXT.en

  const run = async () => {
    const key = getUnlocked()
    if (!key) return toast({ message: text.noKey, tone: 'danger' })
    const lock = !locked
    const yes = await ask({
      title: lock ? text.lockTitle : text.unlockTitle,
      body: lock ? text.lockBody : text.unlockBody,
      confirmLabel: lock ? text.lockConfirm : text.unlockConfirm,
      tone: lock ? 'primary' : 'danger'
    })
    if (!yes) return undefined
    // An image upload still running would add its file after the rows are read, and the reload would drop it.
    if (uploadsPending()) return toast({ message: text.uploading, tone: 'danger' })
    setBusy(true)
    onBusy(true)
    try {
      const flushed = await flush()
      if (flushed !== true) return toast({ message: flushed === 'conflict' ? text.conflict : text.notSaved, tone: 'danger' })
      const done = await swapDraft(draftId, lock, key)
      if (done?.cleanup_incomplete) toast({ message: lock ? text.leftoverLock : text.leftoverUnlock, tone: 'danger' })
      else toast({ message: lock ? text.locked : text.unlocked, tone: 'success' })
      await onSwapped()
    } catch (err) {
      toast({ message: swapErrorText(err, text), tone: 'danger' })
      // No answer: the swap may have committed. The editor reloads, so it never stays editable on a draft that may be locked.
      if (err?.code === 'UNCERTAIN') await Promise.resolve(onSwapped()).catch(() => {})
    } finally {
      setBusy(false)
      onBusy(false)
    }
    return undefined
  }

  if (off) return null
  // In the editor's tools row, not the header: the phone bar holds at most 5 icons and Publish (ui-design skill). On a phone the row
  // shows the icon only (LockDraftButton.css), so the name is on the button too.
  return (
    <div className="lock-draft" lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <Button size="sm" icon="lock" haspopup="dialog" loading={busy} disabled={disabled} onClick={run} ariaLabel={locked ? text.unlock : text.lock} title={locked ? text.unlock : text.lock}>{locked ? text.unlock : text.lock}</Button>
    </div>
  )
}
