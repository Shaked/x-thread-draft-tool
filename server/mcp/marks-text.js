// The marks of a draft as text for an AI app (docs/plans/draft-marks.md section 6.1), in English and Hebrew in one text: the part after the
// JSON of a get_draft result, and the line after an edit that clears marks. Every app that reads tool results reads it, view or not.
// The sentences are server-written (language.js rules; the Hebrew names no tool). The quote and the note are the user's own words: each
// line goes in as a quoted ("> ") line, byte for byte, never as raw markdown (the rule of render/markdown.js and thread-text.js).
import { MARKDOWN_LIMIT } from './render/markdown.js'
import { diagramText, isCustomKind, markKindOf } from '../../src/utils/markKinds.js'

const INTRO_EN =
  "Marks to fix: <n>. The user marked these words for you; a mark's note is the user's own request for that text. " +
  'Fix all marks of a post in one update_post and list their ids in resolve_marks. A mark whose text changed: decide from its note, then clear it with resolve_marks.'
const INTRO_HE =
  'סימונים לתיקון: <n>. המשתמש סימן את המילים האלה בשבילך; הערה בסימון היא בקשה של המשתמש עצמו לגבי הטקסט הזה. ' +
  'לתקן את כל הסימונים של פוסט בעדכון אחד ולשלוח את המזהים שלהם כדי לסגור אותם. סימון שהטקסט שלו השתנה: להחליט לפי ההערה ואז לסגור אותו.'
// Said only when a mark is on an image, an embedded post or a whole post (docs/plans/mark-media.md 6.1).
const MEDIA_EN =
  'A mark on an image, an embedded post or a whole post asks you to change what the post shows: remove_image, add_image_from_url, ' +
  'or embeddedTweet of update_post. Then clear it with update_post and resolve_marks.'
const MEDIA_HE = 'סימון על תמונה, על פוסט מוטמע או על פוסט שלם מבקש לשנות את מה שהפוסט מראה: להסיר או להוסיף תמונה, או להחליף את הפוסט המוטמע. אחר כך לסגור אותו.'
const MEANS = 'What each mark means (מה כל סימון אומר):'
const NOTE_LABEL = 'Note (הערה):'
const CHANGED = ', the text changed (הטקסט השתנה)'
const REMOVED = ', its post was removed (הפוסט נמחק)'
const IMAGE_GONE = ', the image is no longer in the post (התמונה כבר לא בפוסט)'
const EMBED_GONE = ', the embedded post changed or was removed (הפוסט המוטמע השתנה או הוסר)'
const IMAGE_LABEL = 'Image (תמונה):'
const EMBED_LABEL = 'Embedded post (פוסט מוטמע):'
const DIAGRAM_LABEL = 'Diagram (תרשים):'
// A marker of the user's own (#1148, docs/plans/mark-kinds.md 6.1): numbered here, its name and its ask quoted as the user's words.
const CUSTOM_MEANS = (n) => `- Custom marker ${n} (סימון אישי ${n}): the user's own marker; its name and what it asks for are the user's words (סימון של המשתמש עצמו; השם והבקשה במילים שלו).`
const CUSTOM_NAME = 'Name (שם):'
const CUSTOM_ASK = 'Asks for (מבקש):'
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

/** The kind's UI label, its Hebrew label and what it asks for; a kind this build does not know is shown by its id. A marker of the user
 * (`custom` of the route's `kinds`) is "Custom marker <n>", with its name and ask as `own`, quoted where they are shown. */
function kindOf(id, kinds = {}, numbers = new Map()) {
  const kind = markKindOf(id)
  const own = !kind && isCustomKind(id) && kinds[id]?.custom ? kinds[id] : null
  if (own) return { id, label: `Custom marker ${numbers.get(id)}`, labelHe: `סימון אישי ${numbers.get(id)}`, own: { name: own.label, ask: own.en } }
  return { id, label: kind?.label ?? id, labelHe: kind?.labelHe ?? id, en: kind?.en, he: kind?.he }
}

/** What a kind means, under MEANS: what a fixed kind asks for, or a marker's number with its name and ask as quoted lines. */
function meansLines({ label, en, he, own }, numbers, id) {
  if (own) return [CUSTOM_MEANS(numbers.get(id)), `   ${CUSTOM_NAME}`, ...quoted(own.name), `   ${CUSTOM_ASK}`, ...quoted(own.ask)]
  return [`- ${en?.startsWith(`${label}: `) ? '' : `${label}: `}${[en, he].filter(Boolean).join(' ')}`]
}

const STALE = { text: CHANGED, image: IMAGE_GONE, embed: EMBED_GONE, post: '' }

/** Where in the post a mark is, after the post number: nothing for words, else the image, the embedded post or the whole post. */
function placeWords(mark) {
  if (mark.target === 'image') return mark.image_index ? `, image ${mark.image_index} (תמונה ${mark.image_index})` : ', an image (תמונה)'
  if (mark.target === 'embed') return ', the embedded post (הפוסט המוטמע)'
  if (mark.target === 'post') return ', the whole post (כל הפוסט)'
  return ''
}

/** What a mark is on, as quoted lines: the words, the image's or the embedded post's address under its label, and nothing for a whole post. */
function placeLines(mark) {
  if (mark.target === 'post') return []
  if (mark.target === 'image') return [`   ${IMAGE_LABEL}`, ...quoted(mark.quote)]
  if (mark.target === 'embed') return [`   ${EMBED_LABEL}`, ...quoted(mark.quote)]
  return quoted(mark.quote)
}

/** One mark: the numbered line, what it is on, a diagram's language and direction, and (when there is one) its note. */
function markLines(mark, number, kinds, numbers) {
  const { label, labelHe } = kindOf(mark.kind, kinds, numbers)
  const target = mark.target ?? 'text'
  const flags = `${mark.status === 'stale' ? STALE[target] ?? CHANGED : ''}${mark.status === 'gone' ? REMOVED : ''}`
  const lines = [`${number}. Post ${mark.post_index ?? '-'}${placeWords(mark)}, ${label} (${labelHe}), mark ${mark.id}${flags}`, ...placeLines(mark)]
  if (mark.kind === 'diagram') {
    const { en, he } = diagramText(mark.options)
    lines.push(`   ${DIAGRAM_LABEL} ${en} (${he})`)
  }
  if (typeof mark.note === 'string' && mark.note !== '') lines.push(`   ${NOTE_LABEL}`, ...quoted(mark.note))
  return lines
}

/**
 * The marks text for the marks of one draft (the `marks` of GET /drafts/:id/marks, in its order, and its `kinds`). At most MARKDOWN_LIMIT
 * characters: it shows the most marks that fit and then says how many are left; the JSON of the result always holds every mark.
 */
export function marksText(marks, kinds = {}) {
  const total = marks.length
  const numbers = new Map([...new Set(marks.map((mark) => mark.kind).filter((id) => !markKindOf(id) && kinds[id]?.custom))].map((id, i) => [id, i + 1]))
  let shown = total
  let text = render(shown)
  while (text.length > MARKDOWN_LIMIT && shown > 0) text = render(--shown)
  return text

  function render(count) {
    const here = marks.slice(0, count)
    const used = [...new Set(here.map((mark) => mark.kind))].map((id) => kindOf(id, kinds, numbers))
    const lines = [INTRO_EN.replace('<n>', total), INTRO_HE.replace('<n>', total)]
    if (marks.some((mark) => (mark.target ?? 'text') !== 'text')) lines.push(MEDIA_EN, MEDIA_HE)
    if (used.length) lines.push('', MEANS, ...used.flatMap((kind) => meansLines(kind, numbers, kind.id)))
    here.forEach((mark, i) => lines.push('', ...markLines(mark, i + 1, kinds, numbers)))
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
