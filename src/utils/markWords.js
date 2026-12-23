// Words for mark mode (docs/plans/draft-marks.md 3.3). A word is a run of non-space characters with brackets, quote marks and sentence
// punctuation trimmed from both ends; a run made only of those characters stays whole. So `צה"ל,` gives `צה"ל`, `(שלום)` gives `שלום`, and
// `בית־ספר`, `ה-AI`, a link and an emoji are one word each. `Intl.Segmenter` is not used: it splits `ה-AI` and a link into several tiny
// targets, and its answers change between browser versions. Offsets are UTF-16 code units of the post text, as `String#slice` counts them.
const EDGE = '[\\p{Ps}\\p{Pe}\\p{Pi}\\p{Pf}.,;:!?…"]'
const LEADING = new RegExp(`^${EDGE}+`, 'u')
const TRAILING = new RegExp(`${EDGE}+$`, 'u')

/**
 * The text as a row of pieces that cover it whole. A piece is a run of non-space characters (`word`, with its trimmed `start` and `end`) or a
 * run of white space (`space`). `from` and `to` are the piece's own extent. A word piece owns its extent, so a comma at its edge taps that
 * word. A space piece takes the offsets of the word before it, or of the word after it when no word comes before; with no word at all
 * they are null.
 */
export function tokensOf(text) {
  const tokens = []
  for (const match of String(text ?? '').matchAll(/\S+|\s+/gu)) {
    const from = match.index
    const to = from + match[0].length
    if (/^\s/u.test(match[0])) {
      tokens.push({ type: 'space', from, to, start: null, end: null })
      continue
    }
    const run = match[0]
    const lead = run.match(LEADING)?.[0].length ?? 0
    const trail = run.match(TRAILING)?.[0].length ?? 0
    const whole = lead + trail >= run.length
    tokens.push({ type: 'word', from, to, start: whole ? from : from + lead, end: whole ? to : to - trail })
  }
  const first = tokens.findIndex((token) => token.type === 'word')
  let owner = first < 0 ? null : tokens[first]
  for (const token of tokens) {
    if (token.type === 'word') owner = token
    else if (owner) Object.assign(token, { start: owner.start, end: owner.end })
  }
  return tokens
}

/** The words of a post: `[{ start, end }]` in text order. */
export const wordsOf = (text) => tokensOf(text).filter((token) => token.type === 'word').map(({ start, end }) => ({ start, end }))
