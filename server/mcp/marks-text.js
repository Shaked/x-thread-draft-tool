// The marks of a draft as text for an AI app (docs/plans/draft-marks.md section 6.1), in English and Hebrew in one text: the part after the
// JSON of a get_draft result, and the line after an edit that clears marks. Every app that reads tool results reads it, view or not.
// The sentences are server-written (language.js rules; the Hebrew names no tool). The quote and the note are the user's own words: each
// line goes in as a quoted ("> ") line, byte for byte, never as raw markdown (the rule of render/markdown.js and thread-text.js).
import { MARKDOWN_LIMIT } from './render/markdown.js'
import { markKindOf } from '../../src/utils/markKinds.js'

const INTRO_EN =
  "Marks to fix: <n>. The user marked these words for you; a mark's note is the user's own request for that text. " +
  'Fix all marks of a post in one update_post and list their ids in resolve_marks. A mark whose text changed: decide from its note, then clear it with resolve_marks.'
const INTRO_HE =
  'סימונים לתיקון: <n>. המשתמש סימן את המילים האלה בשבילך; הערה בסימון היא בקשה של המשתמש עצמו לגבי הטקסט הזה. ' +
  'לתקן את כל הסימונים של פוסט בעדכון אחד ולשלוח את המזהים שלהם כדי לסגור אותם. סימון שהטקסט שלו השתנה: להחליט לפי ההערה ואז לסגור אותו.'
const MEANS = 'What each mark means (מה כל סימון אומר):'
const NOTE_LABEL = 'Note (הערה):'
const CHANGED = ', the text changed (הטקסט השתנה)'
const REMOVED = ', its post was removed (הפוסט נמחק)'
const MORE_EN = (k) => `... ${k === 1 ? '1 more mark' : `${k} more marks`}: fix and clear these, then call get_draft again.`
const MORE_HE = (k) => `... עוד ${k === 1 ? 'סימון אחד' : `${k} סימונים`}: לתקן ולסגור את אלה, ואז לקרוא שוב את הטיוטה.`

/** The text of a get_draft result when the marks route failed (not 403 or 409): said, so a failed read is not read as "no marks". */
export const MARKS_ERROR =
  'The marks of this draft could not be read now: call get_draft again.\n' + 'לא ניתן היה לקרוא עכשיו את הסימונים של הטיוטה: לקרוא שוב את הטיוטה.'

/** The resolve line after a failed clear: the write worked, the marks are still open. */
export const RESOLVE_FAILED =
  'Saved, but the marks are still open: call update_post with only resolve_marks.\n' + 'נשמר, אבל הסימונים עדיין פתוחים: לסגור אותם שוב בלי לשנות טקסט.'

/** The user's text as quoted lines under a 3-space indent: every line of it starts with "> " (a line break of any kind starts a new one). */
const quoted = (text) => String(text).split(/\r\n|\r|\n/).map((line) => (line ? `   > ${line}` : '   >'))

/** The kind's UI label, its Hebrew label and what it asks for; a kind this build does not know is shown by its id. */
function kindOf(id) {
  const kind = markKindOf(id)
  return { label: kind?.label ?? id, labelHe: kind?.labelHe ?? id, en: kind?.en, he: kind?.he }
}

/** One mark: the numbered line, its quote and (when there is one) its note. */
function markLines(mark, number) {
  const { label, labelHe } = kindOf(mark.kind)
  const flags = `${mark.status === 'stale' ? CHANGED : ''}${mark.status === 'gone' ? REMOVED : ''}`
  const lines = [`${number}. Post ${mark.post_index ?? '-'}, ${label} (${labelHe}), mark ${mark.id}${flags}`, ...quoted(mark.quote)]
  if (typeof mark.note === 'string' && mark.note !== '') lines.push(`   ${NOTE_LABEL}`, ...quoted(mark.note))
  return lines
}

/**
 * The marks text for the marks of one draft (the `marks` of GET /drafts/:id/marks, in its order). At most MARKDOWN_LIMIT characters:
 * it shows the most marks that fit and then says how many are left; the JSON of the result always holds every mark.
 */
export function marksText(marks) {
  const total = marks.length
  let shown = total
  let text = render(shown)
  while (text.length > MARKDOWN_LIMIT && shown > 0) text = render(--shown)
  return text

  function render(count) {
    const here = marks.slice(0, count)
    const kinds = [...new Set(here.map((mark) => mark.kind))].map(kindOf)
    const lines = [INTRO_EN.replace('<n>', total), INTRO_HE.replace('<n>', total)]
    if (kinds.length) lines.push('', MEANS, ...kinds.map(({ label, en, he }) => `- ${en?.startsWith(`${label}: `) ? '' : `${label}: `}${[en, he].filter(Boolean).join(' ')}`))
    here.forEach((mark, i) => lines.push('', ...markLines(mark, i + 1)))
    if (count < total) lines.push('', MORE_EN(total - count), MORE_HE(total - count))
    return lines.join('\n')
  }
}

/** The line after an edit that clears marks: from the answer of POST /drafts/:id/marks/resolve ({ cleared, not_found, open }). */
export function resolveText({ cleared, not_found: notFound, open }) {
  const gone = notFound.length
  const k = cleared.length
  const en = `Cleared ${k === 1 ? '1 mark' : `${k} marks`}; ${open} left on this draft.${gone ? ` ${gone === 1 ? '1 was' : `${gone} were`} already cleared.` : ''}`
  const he = `${k === 1 ? 'נסגר סימון אחד' : `נסגרו ${k} סימונים`}; ${open === 1 ? 'נשאר אחד' : `נשארו ${open}`} בטיוטה.${gone ? ` ${gone === 1 ? 'אחד כבר נסגר' : `${gone} כבר נסגרו`}.` : ''}`
  return `${en}\n${he}`
}
