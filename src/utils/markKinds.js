// The five mark kinds (docs/plans/draft-marks.md section 2). One table for the server (the marks routes and the MCP marks text) and the
// browser (the swatches, the dialog and the lists). The labels are fixed: "My note" covers anything the presets do not. A new kind is a
// code change only, because the database has no check on `kind`.
// label: the UI label (toolbar hint, dialog, accessible names). short: the label in the marks list rows. underline: the CSS text-decoration
// style, so colour is never the only signal. en and he: what an AI app reads. labelHe: the Hebrew name an AI app reads.
export const MARK_KINDS = [
  {
    id: 'hebrew',
    label: 'Fix the Hebrew',
    short: 'Hebrew',
    underline: 'solid',
    en: 'Fix the Hebrew: grammar, spelling, gender and number agreement and natural word order. Keep the meaning and every word that is already right.',
    he: 'לתקן את העברית: דקדוק, כתיב, התאמה במין ובמספר וסדר מילים טבעי. לשמור על המשמעות ועל כל מילה שכבר נכונה.',
    labelHe: 'לתקן עברית'
  },
  {
    id: 'voice',
    label: 'Rephrase like me',
    short: 'My voice',
    underline: 'wavy',
    en: "Rephrase in the author's voice: think like the author and match the tone and words of the rest of the draft. Same idea, new wording.",
    he: 'לנסח מחדש בקול של הכותב: לחשוב כמוהו ולהתאים לטון ולמילים של שאר הטיוטה. אותו רעיון, ניסוח חדש.',
    labelHe: 'לנסח כמוני'
  },
  {
    id: 'shorter',
    label: 'Make it shorter',
    short: 'Shorter',
    underline: 'dashed',
    en: 'Make it shorter: fewer words, the same meaning.',
    he: 'לקצר: פחות מילים, אותה משמעות.',
    labelHe: 'לקצר'
  },
  {
    id: 'clearer',
    label: 'Make it clearer',
    short: 'Clearer',
    underline: 'dotted',
    en: 'Make it clearer: a reader should get it on the first read.',
    he: 'להבהיר: שקורא יבין את זה בקריאה הראשונה.',
    labelHe: 'להבהיר'
  },
  {
    id: 'note',
    label: 'My note',
    short: 'Note',
    underline: 'double',
    en: "Do what the user's note says for this text.",
    he: 'לעשות מה שכתוב בהערה של המשתמש לגבי הטקסט הזה.',
    labelHe: 'הערה שלי'
  }
]

export const MARK_KIND_IDS = MARK_KINDS.map((kind) => kind.id)

/** The kind with this id, or undefined. */
export const markKindOf = (id) => MARK_KINDS.find((kind) => kind.id === id)
