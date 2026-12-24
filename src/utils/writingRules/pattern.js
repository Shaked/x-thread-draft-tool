// The one place that compiles a user's regular expression (#1053). Never give a user's pattern to JavaScript's RegExp: one bad pattern
// could then hold the server or the page for minutes. re2js searches in linear time, but the time also grows with the size of the
// compiled pattern: `a{0,1000}` written 55 times and then `b`, ignoring case, took 35 s for one search of a 4,000-character post. So a
// pattern over MAX_PROGRAM is refused; under it, the slowest single search found took about 0.2 s.
import { RE2JS } from 're2js'

const MAX_PROGRAM = 1000

/** A pattern that cannot be used. The message is the engine's, or says that the pattern is too large. */
export class PatternError extends Error {}

/** The compiled pattern, or a PatternError. Offsets of a match are UTF-16, as in JavaScript strings. */
export function compilePattern(pattern, ignoreCase = false) {
  let compiled
  try {
    compiled = RE2JS.compile(pattern, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0)
  } catch (error) {
    throw new PatternError(error.message)
  }
  if (compiled.programSize() > MAX_PROGRAM) throw new PatternError('the pattern is too large: use fewer or smaller repeat counts such as {1,1000}')
  return compiled
}
