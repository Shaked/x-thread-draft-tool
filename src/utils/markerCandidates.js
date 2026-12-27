// The markers "Suggest markers" looks for in the notes of past marks (#1148, docs/plans/mark-kinds.md 3.3). For each note Jev answers each
// `question` (server/judge/jev.js); a candidate that enough notes ask for is suggested, and "Add" makes it a marker of the account with this
// label, ask and targets, which the user can then change. English only: the label and the ask are the marker's first words, the user's after.
export const MARKER_CANDIDATES = [
  {
    key: 'source',
    label: 'Add a source',
    ask: 'Add a source for this: a link or a name the reader can check.',
    targets: ['text'],
    question: 'Does this note ask to add a source, a link, a reference or evidence for a claim?'
  },
  {
    key: 'example',
    label: 'Add an example',
    ask: 'Add a concrete example that shows this.',
    targets: ['text', 'post'],
    question: 'Does this note ask to add an example, or to make an idea concrete?'
  },
  {
    key: 'facts',
    label: 'Check the facts',
    ask: 'Check that this is true and up to date. Fix it, or say what is wrong.',
    targets: ['text'],
    question: 'Does this note ask to check whether something is true, correct, accurate or up to date?'
  },
  {
    key: 'cut',
    label: 'Cut this',
    ask: 'Remove these words, and keep the post reading well without them.',
    targets: ['text'],
    question: 'Does this note ask to delete, drop or cut the marked words?'
  },
  {
    key: 'hook',
    label: 'Stronger opening',
    ask: 'Make the opening grab the reader: a sharper first line.',
    targets: ['text', 'post'],
    question: 'Does this note ask for a stronger hook, a better opening line or a catchier start?'
  },
  {
    key: 'tone',
    label: 'Change the tone',
    ask: 'Change the tone here: softer, more direct, or less formal, as the note says.',
    targets: ['text'],
    question: 'Does this note ask to change the tone, for example softer, friendlier, less aggressive, more formal or less formal?'
  },
  {
    key: 'term',
    label: 'Use the English term',
    ask: 'Use the common English term here, the way people in the field say it.',
    targets: ['text'],
    question: 'Does this note ask to use an English word or term instead of a translated one, or to translate a term?'
  },
  {
    key: 'split',
    label: 'Split the post',
    ask: 'Split this post into two posts at a natural point.',
    targets: ['post'],
    question: 'Does this note ask to split a post, break it into two posts, or move text to a new post?'
  },
  {
    key: 'action',
    label: 'Add a call to action',
    ask: 'End with a clear call to action: what the reader should do next.',
    targets: ['text', 'post'],
    question: 'Does this note ask to add a call to action, a question to the reader, or a next step?'
  },
  {
    key: 'move',
    label: 'Move this',
    ask: 'Move these words to a better place in the post or the thread.',
    targets: ['text'],
    question: 'Does this note ask to move text, reorder sentences or change the order of ideas?'
  }
]

export const candidateOf = (key) => MARKER_CANDIDATES.find((one) => one.key === key)
