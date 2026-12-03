#!/usr/bin/env node
// Telegram notice for the labels `try-preview` (on a PR), `owner` (on an issue or PR) and
// `cleanup-pr` (on a PR, epic #255 task C3). Epic #241, task N2; template from N4 (#250). Node 20,
// no dependencies. Run by .github/workflows/notify-labels.yml from the default branch; the event
// values come in through environment variables:
//
//   LABEL_NAME, SENDER_LOGIN, OWNER_LOGIN, TARGET_IS_PR ('true'|'false'), TARGET_TITLE, TARGET_URL,
//   TARGET_BODY (the PR body; only its first line is read, and only for cleanup-pr)
//
// The label `owner` also needs GITHUB_TOKEN, ITEM_NUMBER and REPO (owner/name): after NOTIFY_SETTLE_SECONDS
// (default 300) it re-reads the item and sends only for an open, unanswered ask (scripts/needs-you.mjs).
//
// A dry run (NOTIFY_DRY_RUN=1) makes no network call, so it skips this check and previews the plain message.
//
// Only a label added by the repository owner sends. Without the two Telegram secrets it prints a
// skip line and exits 0 (see notify-telegram.mjs). It never throws and never prints a secret.

import { pathToFileURL } from 'node:url'
import { buildMessage, notify } from './notify-telegram.mjs'
import { needsYou, readItem } from './needs-you.mjs'

// Returns { kind, data } for the label event, or null when this event sends nothing.
export function labelMessage({ label = '', sender = '', owner = '', isPr = false, title = '', url = '', body = '' }) {
  if (!owner || String(sender).toLowerCase() !== String(owner).toLowerCase()) return null
  if (label === 'try-preview') return isPr ? { kind: 'preview', data: { title, url } } : null
  if (label === 'owner') return { kind: 'owner', data: { title, url } }
  if (label === 'cleanup-pr') return isPr ? { kind: 'cleanup', data: { title, url, body } } : null
  return null
}

// Waits the settle time, re-reads the item and applies the rule. Returns the verdict to send, or null
// after logging why nothing is sent.
async function ownerVerdict(env, { fetchImpl, log, sleep, now }) {
  const settle = env.NOTIFY_SETTLE_SECONDS === undefined || env.NOTIFY_SETTLE_SECONDS === '' ? 300 : Number(env.NOTIFY_SETTLE_SECONDS)
  if (settle > 0) await sleep(settle * 1000)
  try {
    const { item, timeline } = await readItem({ repo: env.REPO || '', number: env.ITEM_NUMBER || '', token: env.GITHUB_TOKEN || '', fetchImpl })
    const verdict = needsYou({ item, timeline, now: now(), owner: env.OWNER_LOGIN || '', settleSeconds: settle })
    if (verdict.send) return verdict
    log(`notify skipped: ${verdict.reason}`)
  } catch (err) {
    log(`notify skipped: could not read the item (${err?.message || 'error'})`)
  }
  return null
}

// Builds the message from the environment and sends it. `fetchImpl` and `log` are parameters for tests.
export async function run(env = {}, { fetchImpl = fetch, log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const picked = labelMessage({
    label: env.LABEL_NAME,
    sender: env.SENDER_LOGIN,
    owner: env.OWNER_LOGIN,
    isPr: env.TARGET_IS_PR === 'true',
    title: env.TARGET_TITLE,
    url: env.TARGET_URL,
    body: env.TARGET_BODY,
  })
  if (picked?.kind === 'owner' && env.NOTIFY_DRY_RUN !== '1' && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const verdict = await ownerVerdict(env, { fetchImpl, log, sleep, now })
    if (!verdict) return 'skipped'
    picked.data.ask = verdict.ask
  }
  const message = picked && buildMessage(picked.kind, picked.data)
  if (!message) {
    log('notify skipped: this label event sends nothing')
    return 'skipped'
  }
  return notify({ token: env.TELEGRAM_BOT_TOKEN || '', chatId: env.TELEGRAM_CHAT_ID || '', dryRun: env.NOTIFY_DRY_RUN === '1', ...message, fetchImpl, log })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.env)
    .catch((err) => console.log(`notify failed: ${err?.name || 'error'}`))
    .finally(() => process.exit(0))
}
