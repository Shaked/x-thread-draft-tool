// The mark kinds (docs/plans/draft-marks.md section 2, docs/plans/mark-media.md section 2). One table for the server (the marks routes and the
// MCP marks text) and the browser (the swatches, the dialogs and the lists). The labels are fixed: "My note" covers anything the presets do not.
// A new kind is a code change only, because the database has no check on `kind`.
// label: the UI label (toolbar hint, dialog, accessible names). short: the label in the marks list rows. underline: the CSS text-decoration
// style of a kind drawn on words, so colour is never the only signal (null for a kind that is never drawn on words). en and he: what an AI
// app reads. labelHe: the Hebrew name an AI app reads. targets: what a mark of the kind can be on (MARK_TARGETS).
export const MARK_TARGETS = ['text', 'image', 'embed', 'post']
const TEXT = ['text']

export const MARK_KINDS = [
  {
    id: 'hebrew',
    label: 'Fix the Hebrew',
    short: 'Hebrew',
    underline: 'solid',
    targets: TEXT,
    en: 'Fix the Hebrew: grammar, spelling, gender and number agreement and natural word order. Keep the meaning and every word that is already right.',
    he: 'לתקן את העברית: דקדוק, כתיב, התאמה במין ובמספר וסדר מילים טבעי. לשמור על המשמעות ועל כל מילה שכבר נכונה.',
    labelHe: 'לתקן עברית'
  },
  {
    id: 'voice',
    label: 'Rephrase like me',
    short: 'My voice',
    underline: 'wavy',
    targets: TEXT,
    en: "Rephrase in the author's voice: think like the author and match the tone and words of the rest of the draft. Same idea, new wording.",
    he: 'לנסח מחדש בקול של הכותב: לחשוב כמוהו ולהתאים לטון ולמילים של שאר הטיוטה. אותו רעיון, ניסוח חדש.',
    labelHe: 'לנסח כמוני'
  },
  {
    id: 'shorter',
    label: 'Make it shorter',
    short: 'Shorter',
    underline: 'dashed',
    targets: TEXT,
    en: 'Make it shorter: fewer words, the same meaning.',
    he: 'לקצר: פחות מילים, אותה משמעות.',
    labelHe: 'לקצר'
  },
  {
    id: 'clearer',
    label: 'Make it clearer',
    short: 'Clearer',
    underline: 'dotted',
    targets: TEXT,
    en: 'Make it clearer: a reader should get it on the first read.',
    he: 'להבהיר: שקורא יבין את זה בקריאה הראשונה.',
    labelHe: 'להבהיר'
  },
  {
    id: 'note',
    label: 'My note',
    short: 'Note',
    underline: 'double',
    targets: MARK_TARGETS,
    en: "Do what the user's note says for this text.",
    he: 'לעשות מה שכתוב בהערה של המשתמש לגבי הטקסט הזה.',
    labelHe: 'הערה שלי'
  },
  {
    id: 'remove',
    label: 'Remove it',
    short: 'Remove',
    underline: null,
    targets: ['image', 'embed'],
    en: 'Remove it: take the marked image or embedded post out of the post. Keep the text.',
    he: 'להסיר: להוציא מהפוסט את התמונה או את הפוסט המוטמע שסומנו. לא לגעת בטקסט.',
    labelHe: 'להסיר'
  },
  {
    id: 'add_image',
    label: 'Add an image',
    short: 'Image',
    underline: null,
    targets: ['post'],
    en: 'Add an image: this post needs one. Find or make an image that shows what the post says and add it to the post (at most 4). The note, if there is one, says what it should show.',
    he: 'להוסיף תמונה: לפוסט הזה חסרה תמונה. למצוא או ליצור תמונה שמראה את מה שהפוסט אומר ולהוסיף אותה לפוסט (עד 4). ההערה, אם יש, אומרת מה היא צריכה להראות.',
    labelHe: 'להוסיף תמונה'
  },
  {
    id: 'add_embed',
    label: 'Embed a post',
    short: 'Embed',
    underline: null,
    targets: ['post'],
    en: 'Embed a post: this post should quote a post from X. Find that post and set it as the embedded post. The note, if there is one, says which.',
    he: 'להטמיע פוסט: הפוסט הזה צריך לצטט פוסט מאקס. למצוא את הפוסט ולהגדיר אותו כפוסט המוטמע. ההערה, אם יש, אומרת איזה.',
    labelHe: 'להטמיע פוסט'
  },
  {
    id: 'find_mine',
    label: 'Find in my X posts',
    short: 'My posts',
    underline: null,
    targets: ['post'],
    en: "Find in my X posts: search the author's own earlier posts on X for one that fits here, then embed it or reuse its words, as the note says. Say which post you used. If you cannot search X, say so and leave the mark open.",
    he: 'לחפש בפוסטים שלי: לחפש בפוסטים הקודמים של הכותב באקס פוסט שמתאים כאן, ואז להטמיע אותו או להשתמש במילים שלו, כמו שההערה אומרת. לומר באיזה פוסט השתמשת. אם אי אפשר לחפש באקס, לומר את זה ולהשאיר את הסימון פתוח.',
    labelHe: 'לחפש בפוסטים שלי'
  },
  {
    id: 'diagram',
    label: 'Make a diagram',
    short: 'Diagram',
    underline: null,
    targets: ['post', 'image'],
    en: 'Make a diagram: draw a flow diagram of the steps the note gives (with no note, invent the flow from what the post says), with its words in the language and its flow in the direction given, and add it to the post as an image. On a marked image, the diagram takes its place.',
    he: 'ליצור תרשים: לצייר תרשים זרימה של השלבים שההערה נותנת (בלי הערה, להמציא את הזרימה ממה שהפוסט אומר), עם המילים בשפה ועם הזרימה בכיוון שנבחרו, ולהוסיף אותו לפוסט כתמונה. על תמונה מסומנת, התרשים בא במקומה.',
    labelHe: 'ליצור תרשים'
  }
]

export const MARK_KIND_IDS = MARK_KINDS.map((kind) => kind.id)

/** The kind with this id, or undefined. */
export const markKindOf = (id) => MARK_KINDS.find((kind) => kind.id === id)

/** The kinds a mark on `target` can have, in table order. */
export const kindsFor = (target) => MARK_KINDS.filter((kind) => kind.targets.includes(target))

/** The kinds drawn on words: the swatches of mark mode and of the mark dialog. */
export const TEXT_KIND_IDS = kindsFor('text').map((kind) => kind.id)

/** The target of a mark: `text` for a mark stored before targets existed. */
export const targetOf = (mark) => mark?.target ?? 'text'

// What a diagram mark asks for (docs/plans/mark-media.md 2.2): the language of its words and the direction of its flow. `label` is the UI text.
export const DIAGRAM_LANGUAGES = [
  { id: 'post', label: "The post's", en: "the post's language", he: 'בשפת הפוסט' },
  { id: 'he', label: 'Hebrew', en: 'Hebrew', he: 'בעברית' },
  { id: 'en', label: 'English', en: 'English', he: 'באנגלית' }
]
export const DIAGRAM_DIRECTIONS = [
  { id: 'reading', label: 'Reading direction', en: 'in the reading direction of that language', he: 'בכיוון הקריאה של השפה' },
  { id: 'rtl', label: 'Right to left', en: 'right to left', he: 'מימין לשמאל' },
  { id: 'ltr', label: 'Left to right', en: 'left to right', he: 'משמאל לימין' },
  { id: 'ttb', label: 'Top to bottom', en: 'top to bottom', he: 'מלמעלה למטה' }
]
export const DIAGRAM_DEFAULTS = { language: 'post', direction: 'reading' }

/** The options of a diagram mark in words, English and Hebrew: `{ en, he }`. Unknown values read as the defaults. */
export function diagramText(options) {
  const language = DIAGRAM_LANGUAGES.find((one) => one.id === options?.language) ?? DIAGRAM_LANGUAGES[0]
  const direction = DIAGRAM_DIRECTIONS.find((one) => one.id === options?.direction) ?? DIAGRAM_DIRECTIONS[0]
  return { en: `words in ${language.en}, flow ${direction.en}`, he: `מילים ${language.he}, זרימה ${direction.he}` }
}
