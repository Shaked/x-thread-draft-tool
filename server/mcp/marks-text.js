import { MARKDOWN_LIMIT } from './render/markdown.js'
import { diagramText, isCustomKind, markKindOf } from '../../src/utils/markKinds.js'

const INTRO_EN =
  "Marks to fix: <n>. The user marked these words for you; a mark's note is the user's own request for that text. " +
  'When given mark IDs, handle only those IDs, even for linked marks. Leave missing or uncertain targets open. Otherwise fix all marks of a post in one update_post. List only completed marks in resolve_marks, each as id@revision.'
const INTRO_HE =
  'סימונים לתיקון: <n>. המשתמש סימן את המילים האלה בשבילך; הערה בסימון היא בקשה של המשתמש עצמו לגבי הטקסט הזה. ' +
  'אם נבחרו מזהי סימונים, לטפל רק בהם גם אם יש סימונים מקושרים. להשאיר פתוחים סימונים שהיעד שלהם חסר או לא ברור. אחרת לתקן את כל הסימונים של פוסט בעדכון אחד. לסגור רק סימונים שטופלו, כל אחד עם המזהה המלא כמו שהוא כתוב כאן.'
const MEDIA_EN =
  'For media requests, change what the post shows using remove_image, add_image_from_url, ' +
  'or embeddedTweet of update_post. Then clear it with update_post and resolve_marks.'
const MEDIA_HE = 'בבקשות מדיה יש לשנות את מה שהפוסט מציג, למשל להסיר או להוסיף תמונה, או להחליף את הפוסט המוטמע. אחר כך לסגור אותו.'
const MEANS = 'What each mark means (מה כל סימון אומר):'
const NOTE_LABEL = 'Note (הערה):'
const CHANGED = ', the text changed (הטקסט השתנה)'
const REMOVED = ', its post was removed (הפוסט נמחק)'
const IMAGE_GONE = ', the image is no longer in the post (התמונה כבר לא בפוסט)'
const EMBED_GONE = ', the embedded post changed or was removed (הפוסט המוטמע השתנה או הוסר)'
const IMAGE_LABEL = 'Image (תמונה):'
const EMBED_LABEL = 'Embedded post (פוסט מוטמע):'
const DIAGRAM_LABEL = 'Diagram (תרשים):'
const CUSTOM_MEANS = (n) => `- Custom marker ${n} (סימון אישי ${n}): the user's own marker; its name and what it asks for are the user's words (סימון של המשתמש עצמו; השם והבקשה במילים שלו).`
const CUSTOM_NAME = 'Name (שם):'
const CUSTOM_ASK = 'Asks for (מבקש):'
const MORE_EN = (k) => `... ${k === 1 ? '1 more mark' : `${k} more marks`}: handle only requested marks, then call get_draft again.`
const MORE_HE = (k) => `... עוד ${k === 1 ? 'סימון אחד' : `${k} סימונים`}: לטפל רק בסימונים המבוקשים ואז לקרוא שוב את הטיוטה.`

export const MARKS_ERROR =
  'The marks of this draft could not be read now: call get_draft again.\n' + 'לא ניתן היה לקרוא עכשיו את הסימונים של הטיוטה: לקרוא שוב את הטיוטה.'

export const RESOLVE_FAILED =
  'Saved, but the marks are still open: call update_post with only resolve_marks.\n' + 'נשמר, אבל הסימונים עדיין פתוחים: לסגור אותם שוב בלי לשנות טקסט.'

const quoted = (text) => String(text).split(/\r\n|\r|\n/).map((line) => (line ? `   > ${line}` : '   >'))

function kindOf(id, kinds = {}, numbers = new Map()) {
  const kind = markKindOf(id)
  const own = !kind && isCustomKind(id) && kinds[id]?.custom ? kinds[id] : null
  if (own) return { id, label: `Custom marker ${numbers.get(id)}`, labelHe: `סימון אישי ${numbers.get(id)}`, own: { name: own.label, ask: own.en } }
  return { id, label: kind?.label ?? id, labelHe: kind?.labelHe ?? id, en: kind?.en, he: kind?.he }
}

function meansLines({ label, en, he, own }, numbers, id) {
  if (own) return [CUSTOM_MEANS(numbers.get(id)), `   ${CUSTOM_NAME}`, ...quoted(own.name), `   ${CUSTOM_ASK}`, ...quoted(own.ask)]
  return [`- ${en?.startsWith(`${label}: `) ? '' : `${label}: `}${[en, he].filter(Boolean).join(' ')}`]
}

const STALE = { text: CHANGED, image: IMAGE_GONE, embed: EMBED_GONE, post: '' }

function placeWords(mark) {
  if (mark.target === 'image') return mark.image_index ? `, image ${mark.image_index} (תמונה ${mark.image_index})` : ', an image (תמונה)'
  if (mark.target === 'embed') return ', the embedded post (הפוסט המוטמע)'
  if (mark.target === 'post') return ', the whole post (כל הפוסט)'
  return ''
}

function placeLines(mark) {
  if (mark.target === 'post') return []
  if (mark.target === 'image') return [`   ${IMAGE_LABEL}`, ...quoted(mark.quote)]
  if (mark.target === 'embed') return [`   ${EMBED_LABEL}`, ...quoted(mark.quote)]
  return quoted(mark.quote)
}

function markLines(mark, number, kinds, numbers) {
  const { label, labelHe } = kindOf(mark.kind, kinds, numbers)
  const target = mark.target ?? 'text'
  const flags = `${mark.status === 'stale' ? STALE[target] ?? CHANGED : ''}${mark.status === 'gone' ? REMOVED : ''}`
  const lines = [`${number}. Post ${mark.post_index ?? '-'}${placeWords(mark)}, ${label} (${labelHe}), mark ${mark.id}${mark.revision ? `@${mark.revision}` : ''}${flags}`, ...placeLines(mark)]
  if (mark.kind === 'find_mine' && mark.linked_mark_id) {
    lines.push(`   Only if both marks are requested, find one of the author's X posts and embed that result for mark ${mark.linked_mark_id}. If you cannot search, leave both marks open.`)
    lines.push('   רק אם שני הסימונים התבקשו, לחפש פוסט קודם של הכותב באקס ולהטמיע את הפוסט שנמצא. אם אין אפשרות לחפש, להשאיר את שני הסימונים פתוחים.')
  }
  if (mark.kind === 'diagram') {
    const { en, he } = diagramText(mark.options)
    lines.push(`   ${DIAGRAM_LABEL} ${en} (${he})`)
  }
  if (typeof mark.note === 'string' && mark.note !== '') lines.push(`   ${NOTE_LABEL}`, ...quoted(mark.note))
  return lines
}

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
    if (here.some((mark) => (mark.target ?? 'text') !== 'text' && mark.kind !== 'post_length')) lines.push(MEDIA_EN, MEDIA_HE)
    if (used.length) lines.push('', MEANS, ...used.flatMap((kind) => meansLines(kind, numbers, kind.id)))
    here.forEach((mark, i) => lines.push('', ...markLines(mark, i + 1, kinds, numbers)))
    if (count < total) lines.push('', MORE_EN(total - count), MORE_HE(total - count))
    return lines.join('\n')
  }
}

const CHANGED_MARKS_EN = (n) => ` The user changed ${n === 1 ? '1 mark' : `${n} marks`} after you read ${n === 1 ? 'it, so it stays' : 'them, so they stay'} open: call get_draft for the new request. Any edit in this call was saved; do not repeat it.`
const CHANGED_MARKS_HE = (n) => ` ${n === 1 ? 'סימון אחד השתנה' : `${n} סימונים השתנו`} אחרי הקריאה ולכן ${n === 1 ? 'נשאר פתוח' : 'נשארו פתוחים'}: לקרוא שוב את הטיוטה כדי לראות את הבקשה החדשה. אם נשמרה עריכה, לא לחזור עליה.`

export function resolveText({ cleared, not_found: notFound, changed = [], open }) {
  const gone = notFound.length
  const k = cleared.length
  const en = `Cleared ${k === 1 ? '1 mark' : `${k} marks`}; ${open} left on this draft.${gone ? ` ${gone === 1 ? '1 was' : `${gone} were`} already cleared.` : ''}${changed.length ? CHANGED_MARKS_EN(changed.length) : ''}`
  const he = `${k === 1 ? 'נסגר סימון אחד' : `נסגרו ${k} סימונים`}; ${open === 1 ? 'נשאר אחד' : `נשארו ${open}`} בטיוטה.${gone ? ` ${gone === 1 ? 'אחד כבר נסגר' : `${gone} כבר נסגרו`}.` : ''}${changed.length ? CHANGED_MARKS_HE(changed.length) : ''}`
  return `${en}\n${he}`
}
