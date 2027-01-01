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
// against the app without the change wrote, a picture that looks the same there does not show the change. The run fails, so
// that the entry names the page and the buttons that show it, or says ", nothing to see". Then the notice sends text only.
//
// Needs the built app and the local API, as scripts/ui-shot.mjs does. Exits 1 when a page fails or a picture is too big.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseScreens, SAMPLE_DRAFT } from './screens-route.mjs'
import { launchBrowser, shotName } from './ui-shot.mjs'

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

/**
 * Pure: how many pixels of one picture do not fit the pixels around the same place in the other one, both ways. So text that
 * is drawn a part of a pixel to the side counts as the same, and other words do not. Each picture is { width, height, data }.
 * It also runs inside the browser, so it uses nothing from this file.
 */
export function changedPixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return Infinity
  const { width, height } = a
  // True when the pixel of `p` is outside the range of the nine pixels around the same place in `q`.
  const alone = (p, q, x, y) => [0, 1, 2].some((c) => {
    let [low, high] = [255, 0]
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
        const value = q.data[(v * width + u) * 4 + c]
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
    const value = p.data[(y * width + x) * 4 + c]
    const room = high - low > 6 ? 64 : 6 // more beside an edge, such as a letter; little on an even area, so a new tint counts
    return value < low - room || value > high + room
  })
  let count = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alone(a, b, x, y) || alone(b, a, x, y)) count += 1
  return count
}

// Runs in the browser: decodes the two pictures and compares them with `source`, the text of changedPixels.
async function compareInBrowser([source, ...pictures]) {
  /* global Image, OffscreenCanvas */
  const [a, b] = await Promise.all(pictures.map(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height)
  }))
  return new Function(`return ${source}`)()(a, b)
}

const CHANGED_MIN = 30 // pixels: more than the same text moved by a part of a pixel. A small change of words is found by the text.

/** True when a person sees no difference between two pictures, each { bytes, text }: the PNG and the words on the page. A missing one differs. */
export async function samePicture(before, after, browser) {
  if (!before || !after || before.text !== after.text) return false
  if (Buffer.compare(before.bytes, after.bytes) === 0) return true
  const page = await browser.newPage()
  try {
    return (await page.evaluate(compareInBrowser, [changedPixels.toString(), before.bytes.toString('base64'), after.bytes.toString('base64')])) < CHANGED_MIN
  } finally {
    await page.close()
  }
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

// Makes the sample drafts, with two marks on the last one, in the local dev API. Returns { id, clear }:
// that draft's id, and a function that deletes them, because a tap can change a draft and the next entry needs it unchanged.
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
  const ids = []
  for (const [title, posts] of SAMPLES) ids.push((await (await send('/api/drafts', { title, posts })).json()).draft.id)
  const id = ids.at(-1)
  const [first, second] = SAMPLES.at(-1)[1]
  const mark = ({ id: post_id, text }, quote, kind, note) => {
    const start = text.indexOf(quote)
    return send(`/api/drafts/${id}/marks`, { post_id, start, end: start + quote.length, quote, kind, note })
  }
  await mark(first, 'last year', 'note', 'Say which month.')
  await mark(second, 'makes me cut', 'note', 'Give one example.')
  // One cleared mark, so that the History of the marks is not empty.
  const cleared = await (await mark(first, 'plan a text', 'note', 'Too long.')).json()
  await send(`/api/drafts/${id}/marks/resolve`, { ids: [cleared.mark.id], as: 'resolved' })
  const clear = async () => {
    for (const one of ids) await fetch(`${base}/api/drafts/${one}`, { method: 'DELETE', headers })
  }
  return { id, clear }
}

// Takes one entry's picture into <out>/<name>.png. Throws when the page fails, the picture is not usable, or it does not show the change.
async function takePicture({ name, route: named, user, mark, taps, same }, { out, before, browser, sampleId }) {
  const route = named === SAMPLE_DRAFT ? `/draft/${sampleId}` : named
  const work = join(out, '.work', name)
  try {
    // ui-shot exits 1 when the page has a problem (an error, a sideways scroll, a blank page): that fails this picture too.
    // The one answer allowed: a dev user has no key record yet, so GET /api/keys/me says "No key yet" (404, server/routes/keys.js).
    // Every other request, error and blank page still fails the picture. The UI audit tests keep checking the page.
    const shotArgs = ['scripts/ui-shot.mjs', '--user', user, '--routes', route, '--widths', '390', '--scale', '1', '--allow', '404 /api/keys/me', '--fixed-times', '--out', work, ...(mark ? ['--storage', 'xt-draft-mode=mark'] : []), ...(taps ? ['--tap', taps.join(' > ')] : [])]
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
    const text = JSON.parse(readFileSync(join(work, 'report.json'), 'utf8')).cases[0].text
    const at = join(before, name)
    const old = before && existsSync(`${at}.png`) ? { bytes: readFileSync(`${at}.png`), text: readFileSync(`${at}.txt`, 'utf8') } : null
    if (await samePicture(old, { bytes, text }, browser)) {
      if (!same) throw new Error('it looks the same without this pull request. Name the page and the buttons that show the change (Screens: /draft/sample mark mode > 2 marks > History), or end the line with ", nothing to see"')
      console.log(`changelog-screens: ${name}: nothing to see, no picture`)
      return
    }
    writeFileSync(join(out, `${name}.txt`), text)
    writeFileSync(join(out, `${name}.png`), bytes)
    console.log(`changelog-screens: ${named} (${user}) -> ${name}.png (${bytes.length} bytes)`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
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
  const { chromium } = await import('@playwright/test')
  const browser = before ? await launchBrowser(chromium) : null
  let failed = 0
  for (const one of plan) {
    try {
      const samples = await seedSamples(process.env.XT_BASE_URL || 'http://127.0.0.1:4173')
      await takePicture(one, { out, before, browser, sampleId: samples.id }).finally(samples.clear)
    } catch (error) {
      failed += 1
      console.log(`${before ? '::error title=No picture of the change::' : 'no picture: '}${one.name} (${one.route}): ${String(error.message).split('\n')[0]}`)
    }
  }
  await browser?.close()
  rmSync(join(out, '.work'), { recursive: true, force: true })
  if (failed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
