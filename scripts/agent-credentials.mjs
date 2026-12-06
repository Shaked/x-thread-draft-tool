// Local credentials for the agent scripts (plan Task 7.7). The device flow issues a 1-hour access
// token (xta_) and a rotating refresh token (xtr_). This module keeps them in one file and
// refreshes the access token when it is about to expire. The CLI entry points are
// scripts/agent-login.mjs and scripts/xt-token.mjs. The logic lives here so tests can mock fetch.
//
// Stored file (mode 600, directory 700): { base_url, client_id, refresh_token, access_token, access_expires_at }
// access_expires_at is epoch milliseconds. Refreshing rotates refresh_token, so the file is rewritten
// on every refresh.
import { createHash, randomBytes } from 'node:crypto'
import { chmod, link, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

// Refresh this long before the access token's expiry, so a slow request does not start expired.
export const ACCESS_MARGIN_MS = 60_000
const HINT = 'Run npm run agent:login.'

// Lock around read, refresh and save. A refresh is one HTTP call that stops after REFRESH_TIMEOUT_MS,
// well under the stale limit, so a lock older than the stale limit belongs to a crashed process. A
// waiter gives up after the wait limit instead of hanging.
export const LOCK_STALE_MS = 60_000
export const LOCK_WAIT_MS = 30_000
export const REFRESH_TIMEOUT_MS = 20_000
const LOCK_POLL_MS = 50

export class CredentialsError extends Error {
  constructor(message) {
    super(message)
    this.name = 'CredentialsError'
  }
}

/** XT_CREDENTIALS_FILE overrides the default ~/.config/xt/credentials.json. */
export function credentialsFile() {
  return process.env.XT_CREDENTIALS_FILE || path.join(homedir(), '.config', 'xt', 'credentials.json')
}

/** Returns the stored credentials, or null when the file does not exist. */
export async function readCredentials(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new CredentialsError(`${file} is not valid JSON. ${HINT}`)
  }
  if (!data || typeof data.base_url !== 'string' || typeof data.client_id !== 'string' || typeof data.refresh_token !== 'string') {
    throw new CredentialsError(`${file} has no refresh token. ${HINT}`)
  }
  return data
}

/** Writes the credentials with mode 600 in a directory with mode 700. The write is atomic: a reader
 * that does not hold the lock sees the old file or the new one, never a truncated record. */
export async function writeCredentials(file, data) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, file)
  await chmod(file, 0o600)
}

/** Builds the stored record from a token response. `now` is epoch milliseconds. */
function toStored(base, clientId, tokens, now) {
  return {
    base_url: base,
    client_id: clientId,
    refresh_token: tokens.refresh_token,
    access_token: tokens.access_token,
    access_expires_at: now + tokens.expires_in * 1000
  }
}

async function postJson(fetchImpl, url, body) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body)
  })
  const data = await response.json().catch(() => ({}))
  return { status: response.status, data }
}

/**
 * Signs in through GitHub's device flow and saves the pair. `log` receives the sign-in prompt
 * (the user code and URL). The token is never logged. Throws CredentialsError on failure.
 */
export async function loginWithDevice({
  base,
  name,
  file = credentialsFile(),
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  log = console.log
}) {
  const origin = base.replace(/\/$/, '')
  const started = await postJson(fetchImpl, `${origin}/api/auth/device/start`, {})
  if (started.status !== 200) throw new CredentialsError(`Could not start device sign-in (HTTP ${started.status}).`)
  const { device_code: deviceCode, user_code: userCode, verification_uri: verifyUrl, interval, expires_in: expiresIn } = started.data

  log(`Open ${verifyUrl || 'https://github.com/login/device'} and enter: ${userCode}`)

  const deadline = now() + (expiresIn ?? 900) * 1000
  let waitSeconds = interval ?? 5
  while (now() < deadline) {
    await sleep(waitSeconds * 1000)
    const polled = await postJson(fetchImpl, `${origin}/api/auth/device/poll`, { device_code: deviceCode, name })
    if (polled.status === 202) {
      waitSeconds = polled.data.interval ?? waitSeconds
      continue
    }
    if (polled.status === 201) {
      const stored = toStored(origin, polled.data.client_id, polled.data, now())
      await writeCredentials(file, stored)
      return stored
    }
    throw new CredentialsError(`Sign-in failed: ${polled.data.error || `HTTP ${polled.status}`}`)
  }
  throw new CredentialsError('The code expired before it was approved. Run the command again.')
}

// No connection was made, so the server cannot have used the refresh token.
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])

/**
 * Exchanges the stored refresh token for a new pair. The old refresh token is spent. The request stops
 * after timeoutMs. When it stops, or the answer is lost, the outcome is unknown: the thrown error has
 * `outcomeUnknown = true`, because the server may have rotated the token already.
 */
export async function refreshCredentials(stored, { fetchImpl = fetch, now = Date.now(), timeoutMs = REFRESH_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  let data
  try {
    response = await fetchImpl(`${stored.base_url}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: stored.refresh_token,
        client_id: stored.client_id
      }),
      signal: controller.signal
    })
    data = await response.json().catch(() => ({}))
  } catch (err) {
    const unknown = controller.signal.aborted || !NOT_SENT.has(err?.cause?.code ?? err?.code)
    const reason = controller.signal.aborted
      ? `it took longer than ${timeoutMs / 1000} s and was stopped`
      : 'the connection failed'
    const error = new CredentialsError(
      `Could not refresh the access token (${reason}).${unknown ? ` The server may have used the sign-in already; if the next command fails, ${HINT.toLowerCase()}` : ''}`
    )
    error.outcomeUnknown = unknown
    throw error
  } finally {
    clearTimeout(timer)
  }
  if (!response.ok) {
    const error = new CredentialsError(`Could not refresh the access token (${data.error || `HTTP ${response.status}`}). ${HINT}`)
    // A 5xx can follow a committed rotation (the server fails after it, or a proxy gives up while it
    // is slow), so the token may be spent. Only a 4xx is a refusal that leaves it unspent.
    error.outcomeUnknown = response.status >= 500
    throw error
  }
  if (!data.access_token || !data.refresh_token) {
    const error = new CredentialsError(`Could not refresh the access token (the answer had no new tokens). ${HINT}`)
    error.outcomeUnknown = true
    throw error
  }
  return toStored(stored.base_url, stored.client_id, data, now)
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Files are removed by "take, then look": rename the file to a name only this call knows, then check
// the file we now hold. A rename is atomic, so what is checked cannot be swapped for a newer file
// between the check and the removal (a stat followed by unlink can). A taken file that turns out to
// belong to someone else is linked back; the refresh claim (see getAccessToken) makes the rare
// moment in which the path was empty harmless.
async function takeFile(filePath) {
  const taken = `${filePath}.${process.pid}-${randomBytes(6).toString('hex')}.taken`
  try {
    await rename(filePath, taken)
    return taken
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

async function putBack(taken, filePath) {
  try {
    await link(taken, filePath)
  } catch {
    // Something newer is at the path now. Ours is dropped.
  }
  await unlink(taken).catch(() => {})
}

/** Removes the file only when it still holds our token. Anything else is put back untouched. */
async function releaseLock(lockPath, owner) {
  try {
    const taken = await takeFile(lockPath)
    if (!taken) return // Already gone.
    const mine = (await readFile(taken, 'utf8').catch(() => null)) === owner
    if (mine) await unlink(taken).catch(() => {})
    else await putBack(taken, lockPath)
  } catch {
    // Nothing to release.
  }
}

/**
 * Removes a file older than staleMs. Returns true when the path no longer holds a stale file (removed
 * or already gone), false when it holds a fresh one. The age is checked on the file we took, so a fresh
 * file that replaced the stale one is put back, never deleted.
 */
async function removeIfOlder(filePath, staleMs) {
  try {
    if (Date.now() - (await stat(filePath)).mtimeMs <= staleMs) return false
    const taken = await takeFile(filePath)
    if (!taken) return true
    const age = Date.now() - (await stat(taken)).mtimeMs
    if (age > staleMs) {
      await unlink(taken)
      return true
    }
    await putBack(taken, filePath)
    return false
  } catch (err) {
    return err.code === 'ENOENT'
  }
}

/**
 * Removes a lock older than staleMs. Returns true when the caller should retry the exclusive create.
 * One breaker at a time holds the guard file (created with wx, carrying its own token). A guard left by
 * a killed breaker is cleared with the same take-and-check, so a fresh guard is never removed. The lock
 * is removed the same way, so a fresh lock is never removed either.
 */
async function breakStaleLock(lockPath, staleMs) {
  const guard = `${lockPath}.break`
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`
  try {
    await writeFile(guard, token, { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    // Another waiter is breaking the lock. A guard that outlives the stale limit belongs to a killed one.
    await removeIfOlder(guard, staleMs)
    return false
  }
  try {
    return await removeIfOlder(lockPath, staleMs)
  } finally {
    await releaseLock(guard, token)
  }
}

/**
 * Runs fn while holding a cross-process lock next to the credentials file. The lock is a file
 * created with the exclusive flag (wx), released in finally on every path.
 */
export async function withCredentialsLock(file, fn, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  const lockPath = `${file}.lock`
  const owner = `${process.pid}:${randomBytes(8).toString('hex')}`
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      await writeFile(lockPath, owner, { flag: 'wx', mode: 0o600 })
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
    if (await breakStaleLock(lockPath, staleMs)) continue
    if (Date.now() >= deadline) {
      throw new CredentialsError(`Timed out waiting for another xt command to finish refreshing (${lockPath}). Try again.`)
    }
    await delay(LOCK_POLL_MS)
  }
  try {
    return await fn()
  } finally {
    await releaseLock(lockPath, owner)
  }
}

// A refresh token is presented to the server at most once. Before it is, the caller creates this file
// (wx) named after the token's hash. The lock keeps callers from waiting on each other for nothing; this
// claim is what guarantees the single use, even if a lock is broken, lost or taken over.
function claimPath(file, refreshToken) {
  return `${file}.claim-${createHash('sha256').update(refreshToken).digest('hex').slice(0, 16)}`
}

// A claim of a spent token is only kept as a record, so it is removed by age, never by "not mine":
// another command may have claimed a later token and be waiting for the server right now. Tokens
// rotate every hour and a request stops after 20 s, so a claim a day old is never in flight.
const CLAIM_KEEP_MS = 24 * 60 * 60 * 1000

/** Removes claims older than CLAIM_KEEP_MS, except the one named by keep (the current token's). */
async function pruneClaims(file, keep) {
  const dir = path.dirname(file)
  const prefix = `${path.basename(file)}.claim-`
  const names = await readdir(dir).catch(() => [])
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && path.join(dir, name) !== keep)
      .map((name) => removeIfOlder(path.join(dir, name), CLAIM_KEEP_MS))
  )
}

/**
 * Returns a valid access token. It uses the stored one while it is fresh; otherwise it takes the
 * lock, re-reads the file (another command may have refreshed while this one waited), claims the
 * refresh token and only then refreshes and saves the rotated pair. Throws CredentialsError when there
 * is nothing to refresh, or when an earlier command claimed this refresh token and never saved a result.
 */
export async function getAccessToken({
  file = credentialsFile(),
  fetchImpl = fetch,
  now = Date.now,
  lockWaitMs = LOCK_WAIT_MS,
  lockStaleMs = LOCK_STALE_MS,
  refreshTimeoutMs = REFRESH_TIMEOUT_MS
} = {}) {
  const isFresh = (c) => c.access_token && c.access_expires_at - ACCESS_MARGIN_MS > now()

  const stored = await readCredentials(file)
  if (!stored) throw new CredentialsError(`No credentials in ${file}. ${HINT}`)
  if (isFresh(stored)) return stored.access_token

  return withCredentialsLock(
    file,
    async () => {
      for (;;) {
        // Re-read under the lock: a command that held it first has already spent the old refresh token.
        const current = await readCredentials(file)
        if (!current) throw new CredentialsError(`No credentials in ${file}. ${HINT}`)
        if (isFresh(current)) return current.access_token

        const claim = claimPath(file, current.refresh_token)
        const claimToken = `${process.pid}:${randomBytes(8).toString('hex')}`
        try {
          await writeFile(claim, claimToken, { flag: 'wx', mode: 0o600 })
        } catch (err) {
          if (err.code !== 'EEXIST') throw err
          return waitForClaimant(file, claim, current.refresh_token, { isFresh, refreshTimeoutMs })
        }
        // A command that paused after reading may find its claim already pruned. A rotation writes the
        // file before it prunes, so if the file still holds this token now, no one has spent it.
        const again = await readCredentials(file)
        if (again?.refresh_token !== current.refresh_token) {
          await releaseLock(claim, claimToken)
          continue
        }

        let fresh
        try {
          fresh = await refreshCredentials(current, { fetchImpl, now: now(), timeoutMs: refreshTimeoutMs })
        } catch (err) {
          // The server answered with a refusal: the token was not rotated, so the claim is released.
          // A timeout or a lost answer leaves the claim: the token may be spent and must not be sent again.
          if (!err.outcomeUnknown) await releaseLock(claim, claimToken)
          throw err
        }
        await writeCredentials(file, fresh)
        await pruneClaims(file, claimPath(file, fresh.refresh_token))
        return fresh.access_token
      }
    },
    { waitMs: lockWaitMs, staleMs: lockStaleMs }
  )
}

/**
 * The refresh token was claimed by another command. If that command is still within its request time
 * limit, wait for the rotated pair it saves. Otherwise it was killed or stopped, the server may have
 * used the token, and sending it again could revoke the sign-in: fail and say to log in again.
 */
async function waitForClaimant(file, claim, refreshToken, { isFresh, refreshTimeoutMs }) {
  const claimedAt = await stat(claim).then((info) => info.mtimeMs, () => Date.now())
  const giveUpAt = claimedAt + refreshTimeoutMs + Math.min(1000, refreshTimeoutMs)
  for (;;) {
    const latest = await readCredentials(file)
    if (latest && latest.refresh_token !== refreshToken && isFresh(latest)) return latest.access_token
    if (Date.now() >= giveUpAt) break
    await delay(LOCK_POLL_MS)
  }
  throw new CredentialsError(
    `An earlier xt command started refreshing this sign-in and did not save the result, so the server may have used it already. ${HINT}`
  )
}
