#!/usr/bin/env node
// PreToolUse command hook: denies the never-list of docs/operations/permission-policy.md before a Bash command runs.
// No model, no network, no secret. It reads the tool call JSON on stdin and the rules from the machine-readable block in
// the policy doc. A match prints a deny decision on stdout; anything else prints nothing, so the normal permission flow decides.
// It allows one command only, a merge pinned to a full sha in allowedRepo (MERGE below), which the owner wants run without a
// prompt after review; any other allow would skip the owner's prompts. It is fail-safe, not fail-closed: if the policy or the input
// cannot be read, it warns on stderr and stays silent, and it always exits 0.
// Every decision is one JSON line on stderr: tool, decision (deny or silent) and rule id. Never the command text.
// `--dry-run [file]` prints the decision for a JSON file (or stdin) on stdout and logs nothing. `--policy <file>` reads another policy.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

const POLICY_URL = new URL('../docs/operations/permission-policy.md', import.meta.url)
const BLOCK = /<!-- permission-policy:begin -->\s*```json\n([\s\S]*?)\n```\s*<!-- permission-policy:end -->/
const SUBST = '\uE000' // stands for $(...) or `...` inside a word

/** Reads the rules from the policy text. Throws a plain Error when the block is missing or malformed. */
export function parsePolicy(text) {
  const m = BLOCK.exec(text)
  if (!m) throw new Error('no machine-readable block (permission-policy:begin ... end)')
  const doc = JSON.parse(m[1])
  if (doc?.version !== 1) throw new Error('policy block version must be 1')
  if (typeof doc.allowedRepo !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(doc.allowedRepo)) throw new Error('allowedRepo must be owner/name')
  if (!Array.isArray(doc.never)) throw new Error('never must be a list')
  for (const r of doc.never) {
    if (typeof r?.id !== 'string' || typeof r.check !== 'string' || typeof r.reason !== 'string') throw new Error('each never rule needs id, check and reason')
  }
  return doc
}

// ---- a small shell parser: commands as parsed, so quoting cannot hide or fake an argument ----

class ParseError extends Error {}

/** Index of the closing quote of a $'...' string that starts at `i`. */
function ansiCEnd(src, i) {
  let e = i
  while (e < src.length && src[e] !== "'") e += src[e] === '\\' ? 2 : 1
  if (e >= src.length) throw new ParseError('unterminated $\'')
  return e
}

function decodeAnsiC(raw) {
  const named = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', e: '\x1b' }
  return raw.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|u[0-9a-fA-F]{1,4}|.)/g, (_m, g) => {
    if (/^x/.test(g)) return String.fromCharCode(parseInt(g.slice(1), 16))
    if (/^u/.test(g)) return String.fromCharCode(parseInt(g.slice(1), 16))
    if (/^[0-7]+$/.test(g)) return String.fromCharCode(parseInt(g, 8))
    return named[g] ?? g
  })
}

function readWord(src, pos, cmds, depth) {
  let text = ''
  const vars = []
  let quoted = false
  const variable = (inner, literal) => {
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(inner)?.[0]
    text += literal
    // ${#NAME} (length) and ${NAME:+x} / ${NAME+x} (is it set) do not print the value
    if (name && !/^[A-Za-z_]\w*:?\+/.test(inner)) vars.push(name)
  }
  const dollar = (inQuotes) => {
    const n = src[pos.i + 1]
    if (n === "'" && !inQuotes) {
      const e = ansiCEnd(src, pos.i + 2)
      text += decodeAnsiC(src.slice(pos.i + 2, e))
      pos.i = e + 1
    } else if (n === '(') {
      pos.i += 2
      parseList(src, pos, ')', cmds, depth + 1)
      text += SUBST
    } else if (n === '{') {
      const end = src.indexOf('}', pos.i)
      if (end === -1) throw new ParseError('unterminated ${')
      variable(src.slice(pos.i + 2, end), src.slice(pos.i, end + 1))
      pos.i = end + 1
    } else if (/[A-Za-z_]/.test(n || '')) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos.i + 1))[0]
      variable(name, '$' + name)
      pos.i += 1 + name.length
    } else {
      text += '$'
      pos.i += 1
    }
    return inQuotes
  }
  const backtick = () => {
    let e = pos.i + 1
    while (e < src.length && src[e] !== '`') e += src[e] === '\\' ? 2 : 1
    if (e >= src.length) throw new ParseError('unterminated backtick')
    parseList(src.slice(pos.i + 1, e).replace(/\\`/g, '`'), { i: 0 }, null, cmds, depth + 1)
    text += SUBST
    pos.i = e + 1
  }
  const readDouble = () => {
    for (;;) {
      const d = src[pos.i]
      if (d === undefined) throw new ParseError('unterminated quote')
      if (d === '"') { pos.i += 1; return }
      if (d === '\\') {
        if (/["\\$`]/.test(src[pos.i + 1] || '')) text += src[pos.i + 1]
        else if (src[pos.i + 1] !== '\n') text += d + (src[pos.i + 1] ?? '')
        pos.i += 2
      } else if (d === '$') dollar(true)
      else if (d === '`') backtick()
      else { text += d; pos.i += 1 }
    }
  }
  while (pos.i < src.length) {
    const c = src[pos.i]
    if (/[\s;&|()<>]/.test(c)) break
    if (c === '\\') {
      if (src[pos.i + 1] !== '\n') text += src[pos.i + 1] ?? ''
      pos.i += 2
    } else if (c === "'") {
      const e = src.indexOf("'", pos.i + 1)
      if (e === -1) throw new ParseError('unterminated quote')
      text += src.slice(pos.i + 1, e)
      pos.i = e + 1
      quoted = true
    } else if (c === '"') {
      quoted = true
      pos.i += 1
      readDouble()
    } else if (c === '$') dollar(false)
    else if (c === '`') backtick()
    else { text += c; pos.i += 1 }
  }
  return { text, vars, quoted }
}

function skipHeredocs(src, pos, pending, cmds, depth) {
  for (const h of pending) {
    const start = pos.i
    for (;;) {
      if (pos.i >= src.length) break
      let e = src.indexOf('\n', pos.i)
      if (e === -1) e = src.length
      const line = src.slice(pos.i, e)
      pos.i = Math.min(e + 1, src.length)
      if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break
    }
    if (!h.quoted) {
      // an unquoted heredoc body expands $(...): read it as the inside of double quotes, escaping what would end the quote
      const body = src.slice(start, pos.i).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      try { parseList(`"${body}"`, { i: 0 }, null, cmds, depth + 1) } catch (e) { if (!(e instanceof ParseError)) throw e }
    }
  }
  pending.length = 0
}

/** Reads `>file`, `<file`, `<<EOF` and the like. Returns { heredoc } to skip at the next newline and { input }, the word a `<` or `<<<` reads. */
function readRedirect(src, pos, cmds, depth) {
  const op = /^(<<<|<<-?|>>|>\||>&|<&|<>|>|<)/.exec(src.slice(pos.i))[0]
  pos.i += op.length
  while (src[pos.i] === ' ' || src[pos.i] === '\t') pos.i += 1
  const target = readWord(src, pos, cmds, depth)
  if (op === '<<' || op === '<<-') return { heredoc: { delim: target.text, quoted: target.quoted, strip: op === '<<-' } }
  return op === '<' || op === '<<<' || op === '<>' ? { input: target } : {}
}

/** A word of a command, or null for a file descriptor like the 2 of `2>&1`. Throws when the parser makes no progress. */
function readPlainWord(src, pos, cmds, depth) {
  const before = pos.i
  const w = readWord(src, pos, cmds, depth)
  if (pos.i === before) throw new ParseError('no progress') // never loop on a character the parser does not handle
  return /^\d+$/.test(w.text) && (src[pos.i] === '<' || src[pos.i] === '>') ? null : w
}

function parseList(src, pos, closer, cmds, depth) {
  if (depth > 6) throw new ParseError('nested too deep')
  let cur = []
  let paren = 0
  const pending = []
  const end = () => { if (cur.length) cmds.push(cur); cur = [] }
  while (pos.i < src.length) {
    const c = src[pos.i]
    if (c !== '\n' && /\s/.test(c)) pos.i += 1 // every kind of space (\v, \f, U+00A0, U+2028, ...), as readWord stops on them too
    else if (c === '\n') { end(); pos.i += 1; skipHeredocs(src, pos, pending, cmds, depth) }
    else if (c === '#') { const e = src.indexOf('\n', pos.i); pos.i = e === -1 ? src.length : e }
    else if (';&|('.includes(c)) { end(); paren += c === '(' ? 1 : 0; pos.i += 1 }
    else if (c === ')') {
      end()
      pos.i += 1
      if (paren > 0) paren -= 1
      else if (closer === ')') return
    } else if (c === '<' || c === '>') {
      const r = readRedirect(src, pos, cmds, depth)
      if (r.heredoc) pending.push(r.heredoc)
      if (r.input) cur.push(r.input) // `cat < .env` reads .env like `cat .env`
    } else {
      const w = readPlainWord(src, pos, cmds, depth)
      if (w) cur.push(w)
    }
  }
  end()
  if (closer === ')') throw new ParseError('unterminated $(')
}

/** Every simple command in a shell string, each a list of { text, vars }, including $(...), `...`, bash -c and eval bodies. */
export function parseCommands(src, depth = 0) {
  const raw = []
  parseList(src, { i: 0 }, null, raw, depth)
  const out = []
  for (const words of raw) {
    const c = normalize(words)
    if (!c) continue
    out.push(c)
    const shell = ['bash', 'sh', 'zsh', 'dash'].includes(c.name)
    const k = c.args.findIndex((a) => /^-[a-z]*c$/.test(a))
    const inner = shell && k !== -1 ? c.args[c.args[k + 1] === '--' ? k + 2 : k + 1] : c.name === 'eval' ? c.args.join(' ') : null
    if (inner && depth < 4) out.push(...parseCommands(inner, depth + 1))
  }
  return out
}

const LEADING = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', '{', '}'])
const WRAPPERS = new Set(['sudo', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'xargs', 'timeout', 'stdbuf'])

function normalize(words) {
  let i = 0
  let bare = false
  const env = {}
  for (;;) {
    const w = words[i]?.text
    if (w === undefined) break
    const as = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w)
    if (as) env[as[1]] = as[2]
    if (LEADING.has(w) || as) { i += 1; continue }
    if (!WRAPPERS.has(basename(w))) break
    const wrapper = basename(w)
    i += 1
    while (words[i] && (words[i].text.startsWith('-') || (wrapper === 'env' && /^[A-Za-z_]\w*=/.test(words[i].text)))) {
      i += ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-u', '-g', '-C', '-k'].includes(words[i].text) && ['xargs', 'sudo', 'nice', 'env', 'timeout'].includes(wrapper) ? 2 : 1
    }
    if (wrapper === 'timeout') i += 1 // the duration
    if (wrapper === 'env' && i >= words.length) bare = true // `env` alone prints every variable
  }
  const rest = words.slice(i)
  if (!rest.length && !bare) return null
  return { name: rest.length ? basename(rest[0].text) : 'env', args: rest.slice(1).map((w) => w.text), words: rest.slice(1), bare, env }
}

// ---- the checks; a rule in the policy block names one with "check" ----

// A variable whose whole name says it holds a secret: GITHUB_TOKEN, NODE_AUTH_TOKEN, XT_SMOKE_TOKEN_PRODUCTION, ANTHROPIC_API_KEY.
// SECRET_KEY and DEPLOY_KEY match (a prefix is needed before _KEY). KEY, KEY_COUNT, NODE_AUTH, TOKEN_COUNT and SECRET_COUNT_OK do not.
const SECRET_NAME = /^(?:(?:[A-Z0-9]+_)*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_KEY|ACCESS_KEY|CREDENTIALS?|PAT)|(?:[A-Z0-9]+_)+KEY)(?:_(?:PRODUCTION|PREVIEW|STAGING|LOCAL|DEV|TEST|VALUE))?$/i
const SECRET_LITERAL = [
  /gh[pousr]_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{30,}/, /sk-ant-[A-Za-z0-9_-]{20,}/, /\bsk-[A-Za-z0-9]{32,}/,
  /\bAKIA[0-9A-Z]{16}\b/, /xox[baprs]-[A-Za-z0-9-]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
]
const PRINTERS = new Set(['echo', 'printf', 'print', 'tee', 'cat', 'head', 'tail', 'base64', 'xxd', 'od', 'rev', 'tr', 'cut'])
const READERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'bat', 'nl', 'tac', 'strings', 'base64', 'xxd', 'od', 'source', '.', 'grep', 'rg', 'sed', 'awk'])

function isSecretFile(path) {
  const b = path.split('/').pop()
  if (/^\.env(\.[\w.-]+)?$/.test(b)) return !/\.(example|sample|template|dist)$/.test(b)
  if (b === 'environ' || /\/gh\/hosts\.yml$/.test(path)) return true // /proc/self/environ, the gh login file
  return /^id_(rsa|dsa|ecdsa|ed25519)$/.test(b) || /\.(pem|key|p12|pfx)$/.test(b) || /^(\.netrc|\.npmrc|\.git-credentials|credentials(\.json)?)$/.test(b)
}

function gitSub(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(a)) i += 1
    else if (!a.startsWith('-')) return { sub: a, rest: args.slice(i + 1) }
  }
  return null
}

function ghApi(args) {
  const valued = new Set(['-H', '--header', '-f', '--raw-field', '-F', '--field', '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview'])
  let method = ''
  let body = false
  let endpoint = null
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i]
    if (a === '-X' || a === '--method') method = args[++i] || ''
    else if (/^--method=/.test(a)) method = a.slice(9)
    else if (/^-X./.test(a)) method = a.slice(2)
    else if (valued.has(a)) { body ||= ['-f', '--raw-field', '-F', '--field', '--input'].includes(a); i += 1 }
    else if (!a.startsWith('-') && endpoint === null) endpoint = a.replace(/^https?:\/\/[^/]+\//, '').replace(/^\//, '').replace(/\?.*$/, '')
  }
  // gh sends POST when a field or body is given and no method is set
  return { method: (method || (body ? 'POST' : 'GET')).toUpperCase(), endpoint: endpoint || '' }
}

const GH_READS = new Set(['list', 'view', 'status', 'diff', 'checks', 'clone', 'download', 'watch', 'browse'])
/** `gh repo create` always makes a new repository; `gh repo fork <repo>` copies another one. Both are writes outside this repository. */
function makesOtherRepo(args, other) {
  const name = args.slice(2).find((a) => !a.startsWith('-'))
  return args[1] === 'create' ? name === undefined || other(name) : name !== undefined && other(name)
}

const unknown = (s) => /[$*{\uE000]/.test(s)

export const CHECKS = {
  'delete-branch': {
    cmd(c) {
      if (c.name === 'git') {
        const g = gitSub(c.args)
        return g?.sub === 'push' && g.rest.some((a) => a === '--delete' || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a) || a === '--mirror' || a === '--prune' || /^\+?:[^:]/.test(a))
      }
      if (c.name === 'gh' && c.args[0] === 'api') {
        const { method, endpoint } = ghApi(c.args)
        return method === 'DELETE' && /(^|\/)git\/refs(\/|$)|\/branches(\/|$)/.test(endpoint)
      }
      return false
    },
  },
  'other-repo': {
    cmd(c, ctx) {
      if (c.name !== 'gh') return false
      const allowed = ctx.allowedRepo.toLowerCase()
      const other = (repo) => !unknown(repo) && repo.split('/').slice(-2).join('/').toLowerCase() !== allowed
      if (c.args[0] === 'api') {
        const { method, endpoint } = ghApi(c.args)
        if (method === 'GET') return false
        const m = /^repos\/([^/]+)\/([^/]+)/.exec(endpoint)
        if (m) return other(`${m[1]}/${m[2]}`)
        return /^(user\/repos|orgs\/[^/]+\/repos)$/.test(endpoint) // creating a repository
      }
      if (c.args[0] === 'repo' && (c.args[1] === 'create' || c.args[1] === 'fork')) return makesOtherRepo(c.args, other)
      if (GH_READS.has(c.args[1])) return false // list, view, clone and the like only read
      const i = c.args.findIndex((a) => a === '-R' || a === '--repo')
      const target = i !== -1 ? c.args[i + 1] : c.args.find((a) => /^--repo=/.test(a))?.slice(7) ?? c.env.GH_REPO
      return target !== undefined && other(target)
    },
  },
  secret: {
    raw: (src) => SECRET_LITERAL.some((re) => re.test(src)),
    cmd(c) {
      if (c.bare) return true
      const names = c.words.flatMap((w) => w.vars)
      if (c.name === 'gh' && c.args[0] === 'auth') return c.args[1] === 'token' || (c.args[1] === 'status' && c.args.some((a) => a === '-t' || a === '--show-token'))
      if (c.name === 'printenv') return c.args.length === 0 || c.args.some((a) => SECRET_NAME.test(a))
      if (c.name === 'export' || c.name === 'declare' || c.name === 'typeset') return c.args.some((a) => a === '-p' || a === '-x')
      if (c.name === 'set') return c.args.length === 0
      if (PRINTERS.has(c.name) && names.some((n) => SECRET_NAME.test(n))) return true
      return READERS.has(c.name) && c.args.some((a) => !a.startsWith('-') && isSecretFile(a))
    },
  },
  'janitor-run': {
    cmd(c) {
      if (c.name === 'gh' && c.args[0] === 'workflow') return c.args[1] === 'run' && c.args.slice(2).some((a) => /^janitor/i.test(basename(a)))
      if (c.name === 'gh' && c.args[0] === 'api') {
        const { method, endpoint } = ghApi(c.args)
        return method === 'POST' && /\/actions\/workflows\/janitor[^/]*\/dispatches$/.test(endpoint)
      }
      return false // janitor.mjs fetch/report only read: the owner's own /janitor and /status commands run them
    },
  },
}

// The one allowed command, matched on the whole raw text: no space, quote or shell operator can be added. GitHub refuses
// the merge when the head is no longer that sha.
const MERGE = /^gh api -X PUT repos\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pulls\/([1-9][0-9]{0,6})\/merge -f merge_method=merge -f sha=([0-9a-f]{40})(?: --jq '\.merged,\.sha')?$/

/** { decision: 'deny' | 'allow' | 'silent', rule, reason, warnings } for one tool call. Pure: no input text is returned. */
export function decide(input, policy) {
  const tool = typeof input?.tool_name === 'string' ? input.tool_name : ''
  const command = input?.tool_input?.command
  const warnings = []
  if (tool !== 'Bash' || typeof command !== 'string' || !command.trim()) return { tool, decision: 'silent', rule: 'not-bash', warnings }
  const ctx = { allowedRepo: policy.allowedRepo }
  const rules = policy.never.filter((r) => {
    if (CHECKS[r.check]) return true
    warnings.push(`rule ${r.id}: unknown check "${r.check}", skipped`)
    return false
  })
  let cmds = []
  try {
    cmds = parseCommands(command)
  } catch (e) {
    if (!(e instanceof ParseError)) throw e
    warnings.push(`command not parsed (${e.message}); only the whole-text checks ran`)
  }
  for (const r of rules) {
    const check = CHECKS[r.check]
    if ((check.raw && check.raw(command)) || (check.cmd && cmds.some((c) => check.cmd(c, ctx)))) {
      return { tool, decision: 'deny', rule: r.id, reason: r.reason, warnings }
    }
  }
  const m = MERGE.exec(command)
  if (m && !warnings.length && `${m[1]}/${m[2]}`.toLowerCase() === policy.allowedRepo.toLowerCase()) {
    return { tool, decision: 'allow', rule: 'merge-pinned-sha', reason: 'merge pinned to the reviewed sha', warnings }
  }
  return { tool, decision: 'silent', rule: 'none', warnings }
}

function readStdin() {
  try { return readFileSync(0, 'utf8') } catch { return '' }
}

/** The whole hook. `io` carries what the process gives it, so the tests can call it. Returns the exit code (always 0). */
export function run(argv, io) {
  const dry = argv.includes('--dry-run')
  const pi = argv.indexOf('--policy')
  const file = argv.filter((a, i) => !a.startsWith('--') && i !== (pi === -1 ? -1 : pi + 1))[0]
  const log = (o) => { if (!dry) io.stderr(JSON.stringify({ hook: 'permission-policy', at: new Date().toISOString(), ...o })) }
  const silent = (rule) => { log({ tool: '', decision: 'silent', rule }); return 0 }
  try {
    const stdin = dry && file ? readFileSync(file, 'utf8') : io.stdin()
    if (!stdin.trim()) return silent('empty-input')
    let input
    try { input = JSON.parse(stdin) } catch { io.stderr('permission-policy hook: input is not JSON; staying silent'); return silent('bad-input') }
    let policy
    try {
      policy = parsePolicy(readFileSync(pi !== -1 ? argv[pi + 1] : POLICY_URL, 'utf8'))
    } catch (e) {
      io.stderr(`permission-policy hook: cannot use docs/operations/permission-policy.md (${e.message}); staying silent, nothing is denied`)
      log({ tool: input?.tool_name ?? '', decision: 'silent', rule: 'policy-unreadable' })
      return 0
    }
    const d = decide(input, policy)
    for (const w of d.warnings) io.stderr(`permission-policy hook: ${w}`)
    log({ tool: d.tool, decision: d.decision, rule: d.rule })
    if (dry) io.stdout(JSON.stringify({ tool: d.tool, decision: d.decision, rule: d.rule, reason: d.reason ?? null }))
    else if (d.decision === 'deny') {
      io.stdout(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } }))
    } else if (d.decision === 'allow') {
      io.stdout(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: d.reason } }))
    }
  } catch (e) {
    io.stderr(`permission-policy hook: internal error (${e.message}); staying silent`)
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2), {
    stdin: readStdin,
    stdout: (s) => process.stdout.write(s + '\n'),
    stderr: (s) => process.stderr.write(s + '\n'),
  })
}
