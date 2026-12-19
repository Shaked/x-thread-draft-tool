#!/usr/bin/env node
// The picture of each page a pull request's changelog entries name with `Screens: /<route>` (#805 task 2).
// The CI job `changelog-screens` (.github/workflows/tests.yml) runs this on the built app; the deploy notice later
// downloads the pictures from that job (scripts/changelog-pictures.mjs). Each picture is <out>/<entry name>.png:
// 390 px wide, full page, light theme, English, at device scale 1 (scale 2 made the test page 355 KB, over the
// 200 KB limit), and at most 200,000 bytes (the notice's pictureBytes). `Screens: /<route> signed out` takes it signed out.
//
//   BASE_SHA=<base commit> node scripts/changelog-screens.mjs --out test-results/changelog-screens
//
// Needs the built app and the local API, as scripts/ui-shot.mjs does. Exits 1 when a page fails or a picture is too big.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseScreens } from './screens-route.mjs'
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

// The CLI part: runs ui-shot once per page, then writes each picture to <out>/<name>.png. Not unit tested (it needs a browser).
function main() {
  const args = process.argv.slice(2)
  const at = args.indexOf('--out')
  const out = at >= 0 ? args[at + 1] : ''
  const base = process.env.BASE_SHA || ''
  if (!out || !/^[0-9a-f]{7,40}$/.test(base)) {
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
  mkdirSync(out, { recursive: true })
  if (plan.length === 0) {
    console.log('changelog-screens: no changelog entry names a page; nothing to picture')
    return
  }
  let failed = 0
  for (const { name, route, user } of plan) {
    const work = join(out, '.work', name)
    try {
      // ui-shot exits 1 when the page has a problem (an error, a sideways scroll, a blank page): that fails this picture too.
      // The one answer allowed: a dev user has no key record yet, so GET /api/keys/me says "No key yet" (404, server/routes/keys.js).
      // Every other request, error and blank page still fails the picture. The UI audit tests keep checking the page.
      const shotArgs = ['scripts/ui-shot.mjs', '--user', user, '--routes', route, '--widths', '390', '--scale', '1', '--allow', '404 /api/keys/me', '--out', work]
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
      writeFileSync(join(out, `${name}.png`), bytes)
      console.log(`changelog-screens: ${route} (${user}) -> ${name}.png (${bytes.length} bytes)`)
    } catch (error) {
      failed += 1
      console.log(`changelog-screens: ${name} (${route}) failed: ${String(error.message).split('\n')[0]}`)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  rmSync(join(out, '.work'), { recursive: true, force: true })
  if (failed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
