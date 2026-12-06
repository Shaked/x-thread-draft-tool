#!/usr/bin/env node
// The live notice's pictures for pages (#805 task 2). The deployed commit is a merge commit of a pull request. The
// pull request's CI run `Tests` uploaded the pictures of the pages its entries name (artifact `changelog-screens`,
// scripts/changelog-screens.mjs). This downloads them into docs/changelogs/img/ of the checkout, where the notice
// (scripts/notify-telegram.mjs, findScreenshot) finds and checks them. Never fails: no pull request, no run or no
// artifact means no picture, and the notice sends text, as it does for every entry without one.
//
//   GH_TOKEN=<token> REPO=<owner/name> DEPLOY_SHA=<commit> node scripts/changelog-pictures.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findScreenshot } from './notify-telegram.mjs'

const ARTIFACT = 'changelog-screens'
const IMG = 'docs/changelogs/img'

/** Pure: a file name the notice may use: one entry name and .png, no folder, no dots before the extension. */
export function safePictureName(file) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/.test(file)
}

// `gh` reads GH_TOKEN from the environment; nothing here prints a token or an artifact's content.
const ghCli = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 20, stdio: ['ignore', 'pipe', 'inherit'] })

/** Finds the pictures of the pull request that merged `sha` and copies the new ones into `img`. `gh` is injected in tests. */
export function fetchPictures({ repo, sha, dir = tmpdir(), img = IMG, gh = ghCli, picture = findScreenshot }) {
  // The notice sends a picture only when the commit's own entry names one (findScreenshot), so without one the
  // API calls and the artifact download would only cost 1 to 4 seconds of the smoke stage (#885).
  if (!picture(sha)) return { picked: 0, why: 'no changelog entry of the commit names a picture' }
  const heads = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/pulls`]) || '[]')
  const head = heads[0]?.head?.sha
  if (!/^[0-9a-f]{40}$/.test(head || '')) return { picked: 0, why: 'the commit has no pull request' }
  const runs = JSON.parse(gh(['api', `repos/${repo}/actions/runs?head_sha=${head}&per_page=50`]) || '{}').workflow_runs || []
  const run = runs.find((r) => r.name === 'Tests' && r.status === 'completed' && r.conclusion !== 'cancelled')
  if (!run) return { picked: 0, why: 'no completed Tests run for the pull request head' }
  const work = mkdtempSync(join(dir, 'changelog-pictures-'))
  try {
    gh(['run', 'download', String(run.id), '--repo', repo, '--name', ARTIFACT, '--dir', work])
  } catch {
    return { picked: 0, why: 'no changelog-screens artifact on that run' }
  }
  mkdirSync(img, { recursive: true })
  let picked = 0
  // gh may put the files in a folder named after the artifact: look at every path, and use only the base name.
  for (const rel of readdirSync(work, { recursive: true })) {
    const file = basename(rel)
    if (!safePictureName(file) || existsSync(join(img, file))) continue
    copyFileSync(join(work, rel), join(img, file))
    picked += 1
  }
  rmSync(work, { recursive: true, force: true })
  return { picked, why: picked ? `from run ${run.id}` : 'the artifact had no new picture' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const repo = process.env.REPO || ''
    const sha = process.env.DEPLOY_SHA || ''
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{40}$/.test(sha)) {
      console.log('changelog-pictures: needs REPO and DEPLOY_SHA; nothing fetched')
    } else {
      const result = fetchPictures({ repo, sha })
      console.log(`changelog-pictures: ${result.picked} picture(s), ${result.why}`)
    }
  } catch (error) {
    console.log(`changelog-pictures: nothing fetched (${String(error.message).split('\n')[0]})`)
  }
}
