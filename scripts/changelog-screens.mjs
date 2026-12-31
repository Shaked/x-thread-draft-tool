#!/usr/bin/env node
// The picture of each page a pull request's changelog entries name with `Screens: /<route>` (#805 task 2).
// The CI job `changelog-screens` (.github/workflows/tests.yml) runs this on the built app; the deploy notice later
// downloads the pictures from that job (scripts/changelog-pictures.mjs). Each picture is <out>/<entry name>.png:
// 390 px wide, full page, light theme, English, at device scale 1 (scale 2 made the test page 355 KB, over the
// 200 KB limit), and at most 200,000 bytes (the notice's pictureBytes). `Screens: /<route> signed out` takes it signed out.
//
//   BASE_SHA=<base commit> node scripts/changelog-screens.mjs --out test-results/changelog-screens [--before <folder>]
//   BASE_SHA=<base commit> node scripts/changelog-screens.mjs --plan     # prints pages=true or pages=false
//
// The account has sample drafts, so a page is never the empty "No drafts yet" one. With --before, the folder that a run
// against the app without the change wrote, a picture that is the same there is dropped: it does not show the change, and
// the notice then sends text only.
//
// Needs the built app and the local API, as scripts/ui-shot.mjs does. Exits 1 when a page fails or a picture is too big.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseScreens, SAMPLE_DRAFT } from './screens-route.mjs'
import { shotName } from './ui-shot.mjs'

const DIR = 'docs/changelogs/'
export const PICTURE_MAX = 200000 // the owner-updates notice's pictureBytes, and the changelog check's SHOT_MAX
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]

/**
 * Pure: the pages to picture. For each added entry (not README) whose `Screens:` line is a valid route, one
 * { name, route, user } in diff order. `readText(path)` gives the entry's text. Entries without a valid line are left out
 * here; changelog-check reports them.
 */
export function screenPlan(nameStatus, readText) {
  const plan = []
  for (const line of nameStatus.split('\n').filter(Boolean)) {
    const [status, ...paths] = line.split('\t')
    const path = paths.at(-1) || ''
    if (!status.startsWith('A') || !path.startsWith(DIR) || !path.endsWith('.md') || path === `${DIR}README.md`) continue
    const parsed = parseScreens((/^Screens: (.*)$/m.exec(readText(path) || '')?.[1] || '').trim())
    if (parsed) plan.push({ name: path.slice(DIR.length, -3), ...parsed })
  }
  return plan
}

/** Pure: the problem with a picture of `size` bytes whose first four bytes are `head`, or '' when it is a PNG of at most PICTURE_MAX bytes. */
export function pictureProblem(size, head) {
  if (size > PICTURE_MAX) return `the picture is ${size} bytes, over 200,000 bytes`
  if (!PNG_MAGIC.every((b, i) => head[i] === b)) return 'the picture is not a PNG'
  return ''
}

/** Pure: true when both pictures exist and hold the same bytes (one browser draws one page the same way each time). */
export function samePicture(before, after) {
  return Boolean(before && after) && Buffer.compare(before, after) === 0
}

const post = (id, text) => ({ id, text, images: [], embeddedTweet: null })
const SAMPLES = [
  ['Notes for next week', [post('n1', 'Three things I want to write about next week.')]],
  ['Why I write in threads', [
    post('p1', 'I started to write in threads last year. It changed how I plan a text.'),
    post('p2', 'A thread makes me cut: one idea for each post, and no idea without a reason.'),
    post('p3', 'Try it with your next long text. Which post would you drop first?'),
  ]],
]

// Makes the sample drafts, with two marks on the last one, in the local dev API. Returns that draft's id.
async function seedSamples(base) {
  const local = ['http://127.0.0.1:4173', 'http://localhost:4173'].includes(new URL(base).origin)
  const headers = { origin: local ? 'http://127.0.0.1:8787' : new URL(base).origin, 'content-type': 'application/json', 'x-xt-admin': '1' }
  const send = async (path, data) => {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(data) })
    if (!res.ok) throw new Error(`${path} answered ${res.status}`)
    return res
  }
  const session = await send('/api/dev/session', { login: 'ui-shot-admin', admin: true })
  headers.cookie = session.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  for (const name of ['marks', 'mark_brush', 'mark_media', 'mark_kinds']) await send('/api/admin/flags', { name, value: 'on' })
  let id = ''
  for (const [title, posts] of SAMPLES) id = (await (await send('/api/drafts', { title, posts })).json()).draft.id
  const [first, second] = SAMPLES.at(-1)[1]
  const mark = ({ id: post_id, text }, quote, kind, note) => {
    const start = text.indexOf(quote)
    return send(`/api/drafts/${id}/marks`, { post_id, start, end: start + quote.length, quote, kind, note })
  }
  await mark(first, 'last year', 'note', 'Say which month.')
  await mark(second, 'makes me cut', 'note', 'Give one example.')
  return id
}

// The CLI part: runs ui-shot once per page, then writes each picture to <out>/<name>.png. Not unit tested (it needs a browser).
async function main() {
  const args = process.argv.slice(2)
  const at = args.indexOf('--out')
  const out = at >= 0 ? args[at + 1] : ''
  const planOnly = args.includes('--plan')
  const beforeAt = args.indexOf('--before')
  const before = beforeAt >= 0 ? args[beforeAt + 1] : ''
  const base = process.env.BASE_SHA || ''
  if ((!out && !planOnly) || !/^[0-9a-f]{7,40}$/.test(base)) {
    console.log('changelog-screens: needs --out <folder> and BASE_SHA=<base commit>')
    process.exitCode = 2
    return
  }
  const nameStatus = execFileSync('git', ['diff', '--no-renames', '--name-status', `${base}...HEAD`], { encoding: 'utf8' })
  const plan = screenPlan(nameStatus, (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return '' // slop-ok: a missing entry is left out of the plan
    }
  })
  if (planOnly) return console.log(`pages=${plan.length > 0}`)
  mkdirSync(out, { recursive: true })
  if (plan.length === 0) {
    console.log('changelog-screens: no changelog entry names a page; nothing to picture')
    return
  }
  const sampleId = await seedSamples(process.env.XT_BASE_URL || 'http://127.0.0.1:4173')
  let failed = 0
  for (const { name, route: named, user, mark } of plan) {
    const route = named === SAMPLE_DRAFT ? `/draft/${sampleId}` : named
    const work = join(out, '.work', name)
    try {
      // ui-shot exits 1 when the page has a problem (an error, a sideways scroll, a blank page): that fails this picture too.
      // The one answer allowed: a dev user has no key record yet, so GET /api/keys/me says "No key yet" (404, server/routes/keys.js).
      // Every other request, error and blank page still fails the picture. The UI audit tests keep checking the page.
      const shotArgs = ['scripts/ui-shot.mjs', '--user', user, '--routes', route, '--widths', '390', '--scale', '1', '--allow', '404 /api/keys/me', '--fixed-times', '--out', work, ...(mark ? ['--storage', 'xt-draft-mode=mark'] : [])]
      execFileSync(process.execPath, shotArgs, { stdio: 'inherit' })
      // Read the file once and write the bytes that were checked: no check-then-use on a path.
      let bytes
      try {
        bytes = readFileSync(join(work, shotName(route, 390, 'light', 'en')))
      } catch {
        throw new Error(`no picture for ${route}`)
      }
      const problem = pictureProblem(bytes.length, bytes.subarray(0, 4))
      if (problem) throw new Error(problem)
      const old = before && existsSync(join(before, `${name}.png`)) ? readFileSync(join(before, `${name}.png`)) : null
      if (samePicture(old, bytes)) {
        console.log(`::warning title=The picture does not show the change::${name}: ${named} looks the same without this pull request, so the notice sends text only. If a person can see the change, name the page that shows it.`)
        continue
      }
      writeFileSync(join(out, `${name}.png`), bytes)
      console.log(`changelog-screens: ${named} (${user}) -> ${name}.png (${bytes.length} bytes)`)
    } catch (error) {
      failed += 1
      console.log(`changelog-screens: ${name} (${named}) failed: ${String(error.message).split('\n')[0]}`)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  rmSync(join(out, '.work'), { recursive: true, force: true })
  if (failed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
