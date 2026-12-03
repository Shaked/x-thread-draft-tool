// @vitest-environment node
// Implements #273 Task H20 (issue #401): the locked-draft privacy sentences of docs/plans/revisions-and-encryption.md section 3.4
// are in the app word for word (English and Hebrew); banned words appear nowhere in the app's, the MCP server's, the API
// description's and llms.txt text; and "cannot read" is said only on locked-draft screens and texts.
// Reads source files only. No model, no network, no database.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

/** Every .js and .jsx file under src/ and server/mcp/, as repo-relative paths. */
function clientFiles(dir = ['src', 'server/mcp'], out = []) {
  for (const rel of dir) {
    const abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs)) continue
    for (const name of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = path.join(rel, name.name)
      if (name.isDirectory()) clientFiles([child], out)
      else if (/\.(js|jsx)$/.test(name.name) && !/\.test\./.test(name.name)) out.push(child)
    }
  }
  return out
}

// Texts an AI app or a user reads that are not under src/ or server/mcp/: the share page's text (server/share/views.js),
// the API description (server/openapi.js) and llms.txt (public/llms.txt).
const EXTRA_TEXT = ['server/share/views.js', 'server/openapi.js', 'public/llms.txt']
const scanned = () => [...clientFiles(), ...EXTRA_TEXT]

// What the app shows for a locked draft, in LockNotice.jsx. The source keeps the apostrophes escaped (\'), so undo that first.
const lockNotice = read('src/components/LockNotice.jsx').replace(/\\'/g, "'")

// Plan section 3.4, locked draft (C): the sentences that are true today, word for word.
const SHORT_EN = [
  'Locked: your browser encrypts this draft before it is saved.',
  'Only you, and people you send a share link to, can open it.',
  "We, including the app's owner and admin, cannot read what you write in it while the app runs its public code.",
  'Text and images an AI app adds pass through our server.'
]
const DETAILS_EN = [
  'Your browser locks this draft with a key that only your passphrase or recovery code can open.',
  'Our server keeps the locked copy, and your key only in locked form.',
  'AI apps you connected can add text, but they cannot read this draft; what they add, and any image added from a link, passes through our server and is not covered by this promise.',
  'If you lose both your passphrase and your recovery code, nobody can open it, not even us.',
  "This holds as long as the app runs the public code on GitHub."
]
const SHORT_HE = [
  'נעול: הדפדפן שלך מצפין את הטיוטה הזאת לפני שהיא נשמרת.',
  'רק את/ה, ומי ששלחת לו קישור שיתוף, יכולים לפתוח אותה.',
  'אנחנו, כולל הבעלים והמנהל של האפליקציה, לא יכולים לקרוא את מה שכתבת בה, כל עוד האפליקציה מריצה את הקוד הציבורי שלה.',
  'טקסט ותמונות שאפליקציית AI מוסיפה עוברים דרך השרת שלנו.'
]
const DETAILS_HE = [
  'הדפדפן שלך נועל את הטיוטה עם מפתח שרק הסיסמה שלך או קוד השחזור יכולים לפתוח.',
  'השרת שלנו שומר את העותק הנעול, ואת המפתח שלך רק בצורה נעולה.',
  'אפליקציות AI שחיברת יכולות להוסיף טקסט, אבל הן לא יכולות לקרוא את הטיוטה; מה שהן מוסיפות, וכל תמונה שנוספת מקישור, עובר דרך השרת שלנו ולא מכוסה בהבטחה הזאת.',
  'אם תאבד/י גם את הסיסמה וגם את קוד השחזור, אף אחד לא יוכל לפתוח אותה, גם לא אנחנו.',
  'זה נכון כל עוד האפליקציה מריצה את הקוד הציבורי שב-GitHub.'
]

describe('locked-draft privacy sentences (plan section 3.4, issue #401)', () => {
  it('the short lines next to the lock are the plan sentences, English and Hebrew, word for word', () => {
    for (const sentence of [...SHORT_EN, ...SHORT_HE]) expect(lockNotice).toContain(sentence)
  })

  it('the details are the plan sentences, English and Hebrew, word for word', () => {
    for (const sentence of [...DETAILS_EN, ...DETAILS_HE]) expect(lockNotice).toContain(sentence)
  })

  it('the "30 days" sentence is not shown: plan 3.4 allows it only once preview-branch copies are named or cleared', () => {
    expect(lockNotice).not.toContain("Older unlocked copies may stay in our database provider's backups for up to 30 days.")
    expect(lockNotice).not.toContain('עותקים ישנים לא נעולים עשויים להישאר בגיבויים של ספק מסד הנתונים שלנו עד 30 יום.')
  })
})

describe('banned words in client-facing text (plan 3.4)', () => {
  // Spellings and Hebrew forms too. "100 %" is a claim, not a bare number: CSS strings say "width: 100%" everywhere.
  // "100 percent", "100-percent" and "100 אחוז" count only next to a claim word, the same rule as "100 %".
  const BANNED = [
    /zero[\s-]?knowledge/i, /אפס ידע/,
    /military[\s-]?grade/i, /ברמה צבאית/,
    /nobody can ever/i, /אף אחד לא יוכל אף פעם/,
    /100\s?%\s*(secure|safe|private|encrypt)/i, /100\s?%\s*(מאובטח|בטוח|פרטי|מוצפן)/,
    /100[\s-]?percent\s*(secure|safe|private|encrypt)/i, /100\s?אחוז\s*(מאובטח|בטוח|פרטי|מוצפן)/,
    /(מאובטח|בטוח|פרטי|מוצפן)\S*\s*ב-?\s*100\s?%/, /(מאובטח|בטוח|פרטי|מוצפן)\S*\s*ב-?\s*100\s?אחוז/
  ]
  // "end-to-end" and its Hebrew form: banned everywhere. The locked-draft lock notice does not use them.
  const END_TO_END = [/end[\s-]to[\s-]end/i, /מקצה לקצה/]

  it('no scanned file says a banned phrase', () => {
    const hits = []
    for (const file of scanned()) {
      const text = read(file)
      for (const word of BANNED) if (word.test(text)) hits.push(`${file}: ${word}`)
    }
    expect(hits).toEqual([])
  })

  it('"end-to-end" and "end to end" (and the Hebrew form) appear nowhere in the scanned files', () => {
    const hits = scanned().filter((file) => END_TO_END.some((word) => word.test(read(file))))
    expect(hits).toEqual([])
  })
})

describe('"cannot read" is said only on locked-draft screens', () => {
  // English ("cannot read", "can not read", "can't read", "unable to read"), plus the Hebrew house style:
  // "לא יכולים לקרוא", "אי אפשר לקרוא", "לא ניתן לקרוא".
  const SAYS = /cannot read|can not read|can't read|unable to read|לא יכול(?:ים|ות|ה)? לקרוא|אי אפשר לקרוא|לא ניתן לקרוא/i
  const SAYS_ALL = new RegExp(SAYS.source, 'gi')
  const countSays = (line) => (line.match(SAYS_ALL) || []).length
  // A comment line of a .js or .jsx file: a `//` line, or any line inside a block comment (`/* ... */`, JSDoc too).
  // The block state is tracked, so a Markdown bullet ("* we cannot read ...") in a template string is not a comment.
  // The template state is tracked too (#750): a line inside a template string is text, so a `/*` there opens no block,
  // and an unclosed `/*` inside a template string cannot hide the lines after it.
  function commentFlags(lines) {
    let inBlock = false
    let inTemplate = false
    return lines.map((line) => {
      const t = line.trim()
      if (inBlock) {
        if (t.includes('*/')) inBlock = false
        return true
      }
      if (inTemplate) {
        inTemplate = templateOpenAfter(line, true)
        return false
      }
      if (t.startsWith('//')) return true
      if (t.startsWith('/*')) {
        inBlock = !t.includes('*/')
        return true
      }
      inTemplate = templateOpenAfter(line, false)
      return false
    })
  }
  /**
   * Whether a template string is still open after this line. Escaped characters do not count. Outside a template, a backtick
   * inside a single- or double-quoted string is text, and a `//` ends the scan (#750 review).
   */
  function templateOpenAfter(line, open) {
    let quote = null
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '\\') { i++; continue }
      if (open) {
        if (c === '`') open = false
        continue
      }
      if (quote) {
        if (c === quote) quote = null
        continue
      }
      if (c === '/' && line[i + 1] === '/') break
      if (c === "'" || c === '"') quote = c
      else if (c === '`') open = true
    }
    return open
  }
  const isJs = (file) => /\.(js|jsx)$/.test(file)
  const sayingLines = (file) => {
    const lines = read(file).split('\n')
    const flags = isJs(file) ? commentFlags(lines) : []
    return lines.filter((line, i) => SAYS.test(line) && !flags[i])
  }

  // Where "cannot read" may be said: a whole locked-draft module, or only the named line of a shared file.
  const ALLOWED = new Map([
    ['src/components/LockNotice.jsx', null],
    ['server/mcp/locked-text.js', null],
    ['server/mcp/state-line.js', null],
    ['server/mcp/tools.js', (line) => /^const SEALED_NOTE = /.test(line)],
    // The API spec's locked-draft write summaries: "so this text is not covered by cannot read" (the promise's name).
    // The line may say the saying phrase once: the allowed phrase plus a second claim on the same line fails.
    ['server/openapi.js', (line) => /(this text|this title) is not covered by cannot read/.test(line) && countSays(line) === 1]
  ])

  /** prompts.js: "cannot read" may be said only inside the IF_LOCKED constant (English and Hebrew), and nowhere else in the file. */
  function promptProblems() {
    const text = read('server/mcp/prompts.js')
    const start = text.indexOf('const IF_LOCKED =')
    const end = text.indexOf('\nconst NO_DRAFT', start)
    if (start < 0 || end < 0) return ['server/mcp/prompts.js: the IF_LOCKED block is not found']
    const block = text.slice(start, end)
    const problems = []
    // The same comment filter as sayingLines, so a comment inside the block cannot hide a stray line elsewhere.
    const blockLines = block.split('\n')
    const blockFlags = commentFlags(blockLines)
    const inBlock = blockLines.filter((line, i) => SAYS.test(line) && !blockFlags[i]).length
    if (sayingLines('server/mcp/prompts.js').length !== inBlock) {
      problems.push('server/mcp/prompts.js: "cannot read" is said outside the IF_LOCKED constant')
    }
    if (!/cannot read/i.test(block)) problems.push('server/mcp/prompts.js: IF_LOCKED has no English "cannot read"')
    if (!/אי אפשר לקרוא/.test(block)) problems.push('server/mcp/prompts.js: IF_LOCKED has no Hebrew "אי אפשר לקרוא"')
    return problems
  }

  it('only locked-draft texts say "cannot read" (English or Hebrew), and the lock notice does say it', () => {
    const hits = []
    for (const file of scanned()) {
      if (file === 'server/mcp/prompts.js') continue
      const lines = sayingLines(file)
      if (lines.length === 0) continue
      if (!ALLOWED.has(file)) { hits.push(file); continue }
      const only = ALLOWED.get(file)
      if (only) for (const line of lines) if (!only(line)) hits.push(`${file}: ${line.trim().slice(0, 60)}`)
    }
    hits.push(...promptProblems())
    expect(hits).toEqual([])
    expect(lockNotice).toMatch(SAYS)
  })

  it('PrivacyPage.jsx never says "cannot read" itself: its sentences come only from LOCK_TEXT', () => {
    expect(read('src/pages/PrivacyPage.jsx')).not.toMatch(SAYS)
  })

  it('the settings page never says "cannot read" in English or Hebrew (it says nothing is locked yet)', () => {
    expect(read('src/pages/PrivacySettingsPage.jsx')).not.toMatch(SAYS)
  })

  it('commentFlags (#750): a /* or a backtick in a template or quoted string does not hide later lines, and real comments still count', () => {
    // A backtick inside a single-quoted string is text, so the next // line is still a comment.
    expect(commentFlags(["const delimiter = '`'", '// We cannot read this draft.'])).toEqual([false, true])
    // An unclosed /* inside a template string opens no block: the line after it is code text, and the `//` after the template is a comment.
    expect(commentFlags(['const s = `', '/* unclosed', 'We cannot read this.', '`', '// after'])).toEqual([false, false, false, false, true])
    // A real multi-line block comment is skipped until its closing */.
    expect(commentFlags(['/* a real', ' block: we cannot read */', 'const x = 1'])).toEqual([true, true, false])
  })
})

describe('the privacy page (#401)', () => {
  it('shows the lock notice sentences from LOCK_TEXT, one copy, and is routed at /privacy', () => {
    expect(read('src/pages/PrivacyPage.jsx')).toMatch(/import \{ LOCK_TEXT \} from '\.\.\/components\/LockNotice'/)
    expect(read('src/App.jsx')).toMatch(/<Route path="\/privacy" element=\{<PrivacyPage \/>\} \/>/)
  })
})

describe('LOCK_TEXT is read only by the two locked-draft pages (#401)', () => {
  it('no other file under src/ imports or uses LOCK_TEXT, so no other screen can say "cannot read" unseen by the pin', () => {
    const OWN = new Set(['src/components/LockNotice.jsx', 'src/pages/PrivacyPage.jsx'])
    const hits = clientFiles(['src']).filter((file) => !OWN.has(file) && /LOCK_TEXT/.test(read(file)))
    expect(hits).toEqual([])
  })
})
