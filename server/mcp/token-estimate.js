// The size of an MCP call in tokens, as an estimate (#1045). It compares tools with each other; it is not a bill: each AI app
// counts a little differently. On 21 English and Hebrew samples it was within 3% on average of the o200k_base tokenizer.
// Only the number leaves this file: no text is kept.

/** Words, numbers, letters outside ASCII (Hebrew, emoji) and signs, each with the measured share of a token. */
export function estimateTokens(text) {
  let tokens = 0
  for (const [part] of text.matchAll(/[A-Za-z]+|\d+|\P{ASCII}+|[^\P{ASCII}\sA-Za-z\d]+/gu)) {
    if (part.charCodeAt(0) > 127) tokens += part.length * 0.46
    else if (/^\d/.test(part)) tokens += Math.ceil(part.length / 3)
    else if (/^[A-Za-z]/.test(part)) tokens += Math.ceil(part.length / 7)
    else tokens += Math.ceil(part.length / 4)
  }
  return Math.round(tokens)
}

/** The parts of an answer that a model reads: a tool's text parts, the tool list, or the server instructions. Null for the rest. */
function readText(method, result) {
  if (method === 'tools/call') return result.content.map((part) => part.text ?? '').join('\n')
  if (method === 'tools/list') return JSON.stringify(result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))
  return typeof result.instructions === 'string' ? result.instructions : null
}

/**
 * { in, out } of one MCP request, or null when no model reads its answer. `in` is the arguments of a tool call, without `data`:
 * the image bytes come from a view, not from a model.
 */
export function callTokens(method, params, result) {
  const text = readText(method, result)
  if (text === null) return null
  const args = method === 'tools/call' ? { ...params.arguments, data: undefined } : {}
  const written = JSON.stringify(args)
  return { in: written === '{}' ? 0 : estimateTokens(written), out: estimateTokens(text) }
}
