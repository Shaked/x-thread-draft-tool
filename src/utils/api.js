/**
 * Client for the same-origin `/api` function. Every call sends the session cookie.
 * Errors carry the server's message and the HTTP status (`err.status`).
 */

async function request(path, { method = 'GET', body, headers = {}, keepalive = false, signal } = {}) {
  const isRaw = body instanceof Blob
  const init = {
    method,
    credentials: 'same-origin',
    headers: { ...headers },
    keepalive,
    ...(signal && { signal })
  }

  if (isRaw) {
    init.headers['content-type'] = body.type || 'application/octet-stream'
    init.body = body
  } else if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  const response = await fetch(`/api${path}`, init)
  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    const error = new Error(data.error || `HTTP ${response.status}`)
    error.status = response.status
    error.code = data.code
    // A 412 carries the current `version` and `draft` (nothing was written), so the editor can show them.
    error.version = data.version
    error.draft = data.draft
    throw error
  }

  return data
}

// The admin routes (#283) answer only the admin's browser session that sends this header; the server decides.
const PAGE_SIZE = 50

// An admin write whose browser sign-in is older than the server window answers 403 `sign_in_again` (#552). The admin shell
// registers `askSignIn` (the sign-in pop-up); the call is then repeated once. Reads are never refused for this.
let askSignIn = null
export function setAdminSignInHandler(handler) {
  askSignIn = handler
  return () => {
    if (askSignIn === handler) askSignIn = null
  }
}

async function adminWrite(path, body, method = 'POST') {
  const send = () => request(path, { method, body, headers: { 'x-xt-admin': '1' } })
  try {
    return await send()
  } catch (err) {
    if (err.code !== 'sign_in_again' || askSignIn === null) throw err
    const cancelled = () => Object.assign(new Error('You did not sign in, so nothing changed.'), { code: 'sign_in_cancelled' })
    if (!(await askSignIn())) throw cancelled()
    // The pop-up closed. If it was closed without signing in, the repeat is refused again: say so in plain words, never the server text.
    return send().catch((again) => {
      throw again.code === 'sign_in_again' ? cancelled() : again
    })
  }
}

export const adminApi = {
  stats() {
    return request('/admin/stats', { headers: { 'x-xt-admin': '1' } }).then((data) => data.stats)
  },
  // Encryption keys (#756): the admin status lines, and the re-wrap of user keys (dry run first, then apply).
  dataKeys() {
    return request('/admin/status', { headers: { 'x-xt-admin': '1' } }).then((data) => data.data_keys)
  },
  rewrapKeys(dryRun) {
    return adminWrite('/admin/data-keys/rewrap', { dry_run: dryRun })
  },
  // The admin's own login (the confirm_login of the encrypt-drafts job, #771).
  adminLogin() {
    return request('/admin/status', { headers: { 'x-xt-admin': '1' } }).then((data) => data.login)
  },
  // One step of the encrypt-drafts job (#771): { mode, batch, offset, confirm_login }. Counts only.
  encryptDraftsStep(body) {
    return adminWrite('/admin/encryption/job', body)
  },
  users({ q, status, cursor } = {}) {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (status && status !== 'all') params.set('status', status)
    if (cursor) params.set('cursor', cursor)
    const query = params.toString()
    return request(`/admin/users${query ? `?${query}` : ''}`, { headers: { 'x-xt-admin': '1' } })
  },
  user(id) {
    return request(`/admin/users/${encodeURIComponent(id)}`, { headers: { 'x-xt-admin': '1' } }).then((data) => data.user)
  },
  // Suspend, unsuspend and delete (#287). Each needs the typed login; delete is a dry run, then the real call with the token.
  suspend(id, confirmLogin, reason) {
    return adminWrite(`/admin/users/${encodeURIComponent(id)}/suspend`, { confirm_login: confirmLogin, ...(reason ? { reason } : {}) })
  },
  unsuspend(id, confirmLogin) {
    return adminWrite(`/admin/users/${encodeURIComponent(id)}/unsuspend`, { confirm_login: confirmLogin })
  },
  deleteDryRun(id) {
    return adminWrite(`/admin/users/${encodeURIComponent(id)}/delete`, { dry_run: true })
  },
  deleteUser(id, confirmToken, confirmLogin) {
    return adminWrite(`/admin/users/${encodeURIComponent(id)}/delete`, { dry_run: false, confirm_token: confirmToken, confirm_login: confirmLogin })
  },
  audit(before) {
    const query = before ? `&before=${encodeURIComponent(before)}` : ''
    return request(`/admin/audit?limit=${PAGE_SIZE}${query}`, { headers: { 'x-xt-admin': '1' } }).then((data) => data.events)
  },
  startViewAs(userId, reason) {
    return adminWrite('/admin/view-as', { user_id: userId, reason })
  },
  endViewAs() {
    return adminWrite('/admin/view-as', undefined, 'DELETE')
  },
  // Encryption at rest (#764): counts for every account, and another account's `encryption` flag.
  encryptionStats() {
    return request('/admin/encryption', { headers: { 'x-xt-admin': '1' } })
  },
  setUserEncryption(id, value, confirmLogin) {
    return adminWrite(`/admin/users/${encodeURIComponent(id)}/encryption`, { value, confirm_login: confirmLogin }).then((data) => data.user)
  },
  flags() {
    return request('/admin/flags', { headers: { 'x-xt-admin': '1' } }).then((data) => data.flags)
  },
  // `change` is `{ value }`, `{ audience }` or both (none, admin or all, #956).
  setFlag(name, change) {
    return adminWrite('/admin/flags', { name, ...change }).then((data) => data.flags)
  },

  // The metrics views (#337): `by` is route, op or total; a series is requests, p95 or a product column.
  metrics(window, by) {
    return request(`/admin/metrics?window=${window}&by=${by}`, { headers: { 'x-xt-admin': '1' } })
  },
  metricsSeries(name, window) {
    return request(`/admin/metrics/series?name=${name}&window=${window}`, { headers: { 'x-xt-admin': '1' } })
  },
  // The delivery section (#452): the summary lines and the newest delivery events (window is 24h or 7d).
  metricsSummary(window) {
    return request(`/admin/metrics/summary?window=${window}`, { headers: { 'x-xt-admin': '1' } })
  },
  // The delivery events only (ci, speed, deploy): one call each, so a burst of production errors cannot push them out.
  metricsEvents(since) {
    return Promise.all(
      ['ci', 'speed', 'deploy'].map((source) =>
        request(`/admin/metrics/events?source=${source}&limit=20&since=${encodeURIComponent(since)}`, { headers: { 'x-xt-admin': '1' } })
      )
    ).then((lists) => lists.flatMap((list) => list.events).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20))
  }
}

let providersCall = null

export const authApi = {
  me() {
    return request('/auth/me')
  },

  login() {
    window.location.href = '/api/auth/login'
  },

  // Sign in with X (#830): GET /api/auth/x/login answers 404 until the owner sets the X keys.
  loginWithX() {
    window.location.href = '/api/auth/x/login'
  },

  /** Which sign-in buttons to show: `{ github, x }`. One request is shared, so App can start it with /auth/me (#847); a failure is not kept. */
  providers() {
    providersCall ??= request('/auth/providers').catch((error) => {
      providersCall = null
      throw error
    })
    return providersCall
  },

  logout() {
    return request('/auth/logout', { method: 'POST' })
  }
}

export const draftsApi = {
  async list(published) {
    const data = await request(`/drafts?published=${published ? 'true' : 'false'}`)
    return data.drafts
  },

  async create({ title, posts }) {
    const data = await request('/drafts', { method: 'POST', body: { title, posts } })
    return data.draft
  },

  // POST /drafts/:id/duplicate (#786): the server copies the stored posts, so image links stay the stored addresses.
  async duplicate(id) {
    const data = await request(`/drafts/${encodeURIComponent(id)}/duplicate`, { method: 'POST' })
    return data.draft
  },

  async get(id) {
    const data = await request(`/drafts/${encodeURIComponent(id)}`)
    return data.draft
  },

  /**
   * The open editor's cheap "did it change?" check (#360). `version` is the one the editor holds: the server
   * answers 304 with no body when it is current, so `{ changed: false }`. Otherwise `{ changed: true, draft }`.
   */
  async check(id, version) {
    const response = await fetch(`/api/drafts/${encodeURIComponent(id)}`, {
      credentials: 'same-origin',
      headers: { 'if-none-match': `"${version}"` }
    })
    if (response.status === 304) return { changed: false }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(data.error || `HTTP ${response.status}`)
      error.status = response.status
      throw error
    }
    return { changed: true, draft: data.draft }
  },

  /**
   * `version` is the draft version the editor last read or saved. The server refuses a write made on an
   * older version with 412 and writes nothing (`If-Match`). `keepalive` lets a save during page unload finish.
   */
  async update(id, patch, version, { keepalive = false } = {}) {
    const headers = version === undefined ? {} : { 'if-match': `"${version}"` }
    const data = await request(`/drafts/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, headers, keepalive })
    return data.draft
  },

  /**
   * `version` goes as If-Match: a stale one is a 412 (`err.draft` is the current draft) and nothing is published.
   * Answers `{ draft, images_not_deleted }`; `images_not_deleted` is true when the draft is published but some image file stayed.
   */
  async publish(id, version) {
    const headers = version === undefined ? {} : { 'if-match': `"${version}"` }
    const data = await request(`/drafts/${encodeURIComponent(id)}/publish`, { method: 'POST', headers })
    return { draft: data.draft, images_not_deleted: data.images_not_deleted === true }
  },

  /** `version` goes as If-Match: a stale one is a 412 and nothing is deleted. Answers `{ ok, images_not_deleted }`. */
  async remove(id, version) {
    const headers = version === undefined ? {} : { 'if-match': `"${version}"` }
    const data = await request(`/drafts/${encodeURIComponent(id)}`, { method: 'DELETE', headers })
    return { ok: true, images_not_deleted: data.images_not_deleted === true }
  },

  /** The history (H9): `{ revisions, next_before }`, newest first. Pass `next_before` as `before` for older ones. */
  revisions(id, { before } = {}) {
    const query = before ? `?before=${encodeURIComponent(before)}` : ''
    return request(`/drafts/${encodeURIComponent(id)}/revisions${query}`)
  },

  /** One revision: `{ revision, state, against, diff }`. `against` is 'current', a seq, or absent (the revision before). */
  revision(id, seq, against) {
    const query = against === undefined ? '' : `?against=${encodeURIComponent(against)}`
    return request(`/drafts/${encodeURIComponent(id)}/revisions/${encodeURIComponent(seq)}${query}`)
  },

  /** Restore a revision. `version` goes as If-Match: a stale one is a 412 with the current draft. Answers `{ draft, restored_from, images_not_restored, written }`. */
  restoreRevision(id, seq, version) {
    const headers = version === undefined ? {} : { 'if-match': `"${version}"` }
    return request(`/drafts/${encodeURIComponent(id)}/revisions/${encodeURIComponent(seq)}/restore`, { method: 'POST', headers })
  },

  /** Returns the token. No options: a one-time link that expires in an hour (the server default). */
  async createShareToken(id, options) {
    const data = await request(`/drafts/${encodeURIComponent(id)}/share-tokens`, { method: 'POST', body: options })
    return data.token
  },

  /** Who opened the share links of a draft (owner only): `{ total_views, unique_viewers, viewers }`, newest first. */
  shareViews(id) {
    return request(`/drafts/${encodeURIComponent(id)}/share-views`)
  },

  /** Clears the share-link views of a draft (owner only): `{ ok, cleared }`. */
  clearShareViews(id) {
    return request(`/drafts/${encodeURIComponent(id)}/share-views`, { method: 'DELETE' })
  }
}

/**
 * The marks of a draft (docs/plans/draft-marks.md section 5). Marks are never part of the draft: a write here changes no draft version.
 * `err.code` is the server's code (`marks_off`, `locked`, `too_many`, `stale_text`), `err.status` the HTTP status (404 is "already cleared").
 */
export const marksApi = {
  async list(id, etag) {
    const response = await fetch(`/api/drafts/${encodeURIComponent(id)}/marks`, {
      credentials: 'same-origin',
      headers: etag ? { 'if-none-match': etag } : {}
    })
    if (response.status === 304) return { changed: false }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(data.error || `HTTP ${response.status}`)
      error.status = response.status
      error.code = data.code
      throw error
    }
    return { changed: true, marks: data.marks, version: data.version, etag: data.marks_etag ?? response.headers.get('etag') }
  },

  /** `{ post_id, start, end, quote, kind, note? }`. Answers the new mark. */
  async create(id, mark) {
    const data = await request(`/drafts/${encodeURIComponent(id)}/marks`, { method: 'POST', body: mark })
    return data.mark
  },

  async update(id, markId, patch) {
    const data = await request(`/drafts/${encodeURIComponent(id)}/marks/${encodeURIComponent(markId)}`, { method: 'PATCH', body: patch })
    if (data.restored_marks) return { ...data.mark, restored_marks: data.restored_marks }
    return data.split_mark ? { ...data.mark, split_mark: data.split_mark } : data.mark
  },

  /** The cleared marks of a draft, the last cleared first, 20 from `offset`. Answers `{ marks, total, more }`. */
  history(id, offset = 0) {
    return request(`/drafts/${encodeURIComponent(id)}/marks/history?offset=${offset}`)
  },

  /** Opens a cleared mark again, at its old place or at `place`. Answers the mark. */
  async reopen(id, markId, place) {
    const data = await request(`/drafts/${encodeURIComponent(id)}/marks/${encodeURIComponent(markId)}/reopen`, { method: 'POST', body: place ?? {} })
    return data.mark
  },

  /** Clears marks by id (1 to 100). `as` says why: dismissed or cleanup. Answers `{ cleared, not_found, changed?, open }`. */
  resolve(id, ids, as) {
    return request(`/drafts/${encodeURIComponent(id)}/marks/resolve`, { method: 'POST', body: { ids, as } })
  },

  async go(id, body, signal) {
    return (await request(`/drafts/${encodeURIComponent(id)}/marks/go`, { method: 'POST', body, signal })).delivery
  },

  async deliveries(id, requestId, signal) {
    const query = requestId ? `?request_id=${encodeURIComponent(requestId)}` : ''
    return (await request(`/drafts/${encodeURIComponent(id)}/marks/deliveries${query}`, { signal })).deliveries
  }
}

export const botHooksApi = {
  async list(signal) {
    return (await request('/bot-hooks', { signal })).hooks
  },

  async add(body) {
    return (await request('/bot-hooks', { method: 'POST', body })).hook
  },

  async change(id, body) {
    return (await request(`/bot-hooks/${encodeURIComponent(id)}`, { method: 'PATCH', body })).hook
  },

  remove(id) {
    return request(`/bot-hooks/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}

/**
 * The markers of the account (#1148, docs/plans/mark-kinds.md section 5): mark kinds of the user's own, and Suggest markers.
 * `err.code` is the server's code (`mark_kinds_off`, `marker_exists`, `too_many`, or a judge code such as `judge_off` or `judge_limit`).
 */
export const markersApi = {
  list() {
    return request('/mark-kinds')
  },

  async add(marker) {
    return (await request('/mark-kinds', { method: 'POST', body: marker })).marker
  },

  async change(id, patch) {
    return (await request(`/mark-kinds/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })).marker
  },

  remove(id) {
    return request(`/mark-kinds/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  suggest(cursor) {
    return request('/mark-kinds/suggest', { method: 'POST', body: cursor ? { cursor } : {} })
  }
}

export const imagesApi = {
  async upload(file, draftId) {
    const data = await request(`/images?draftId=${encodeURIComponent(draftId)}`, {
      method: 'POST',
      body: file
    })
    return data.url
  },

  /** A locked draft's file (#398), sealed in the browser: only the sealed bytes are sent, under the file id they are bound to. */
  async uploadSealed(draftId, fileId, sealed) {
    const query = `draftId=${encodeURIComponent(draftId)}&fileId=${encodeURIComponent(fileId)}`
    const data = await request(`/images?${query}`, { method: 'POST', body: new Blob([sealed], { type: 'application/octet-stream' }) })
    return data.url
  },

  remove(url) {
    return request('/images', { method: 'DELETE', body: { url } })
  },

  /** The server fetches the image, so the browser's CORS limits do not apply. */
  fromUrl(draftId, url) {
    return request('/images/from-url', { method: 'POST', body: { draftId, url } })
  }
}

// Encryption at rest of the signed-in account's own drafts (#764): counts and the account's mode, never text.
export const encryptionApi = {
  stats() {
    return request('/encryption')
  }
}

export const keysApi = {
  /** The key record, or null when there is none yet (404). A view-as caller gets 403. */
  async get() {
    try {
      return await request('/keys/me')
    } catch (err) {
      if (err.status === 404) return null
      throw err
    }
  },

  /** Creates the record once; later calls replace the wraps only (same public key), with `proof` from keyProof (#394). */
  put(record, proof) {
    return request('/keys/me', { method: 'PUT', body: proof === undefined ? record : { ...record, proof } })
  },

  /** A proof sealed to the stored public key, for keyProof. */
  challenge() {
    return request('/keys/me/challenge', { method: 'POST' })
  }
}

/** The check of a draft against the writing rules (#1053). Both answer the whole check; `ask` first sends the text of the posts to Jev. */
export const ruleCheckApi = {
  /** The check with the rules of the draft's preset: `preset` is its name, and `presets` every name when there is more than one. */
  read(id) {
    return request(`/drafts/${encodeURIComponent(id)}/rule-check`)
  },

  /** `{ preset, presets? }`: the preset the draft is attached to. Works for a locked draft too. */
  preset(id) {
    return request(`/drafts/${encodeURIComponent(id)}/rule-check/preset`)
  },

  /** Attaches the draft to the preset with this name: every later check uses its rules. */
  attach(id, preset) {
    return request(`/drafts/${encodeURIComponent(id)}/rule-check/preset`, { method: 'PUT', body: { preset } })
  },

  /** `{ version, post_id? }`: every post, or one. */
  ask(id, body) {
    return request(`/drafts/${encodeURIComponent(id)}/rule-check/judge`, { method: 'POST', body })
  }
}

// A user's own writing rules (#1053), behind the flag `writing_rules`.
const TEST_BATCH = 20 // the most rules one test request takes
const SAVE_BATCH = 20 // the most changes one save request takes

export const writingRulesApi = {
  /** `{ rules, presets, judge_on }`: `judge_on` is true when the server can ask Jev. */
  list({ examples = false } = {}) {
    return request(`/writing-rules${examples ? '?examples=1' : ''}`)
  },

  /** Adds a rule, or changes the fields sent of the rule with this `id`. A `version` that is old answers 412. */
  save(rule) {
    return request('/writing-rules', { method: 'PATCH', body: { save: [rule] } })
  },

  /**
   * Changes several rules, each with its `id` and `version`, and with `presets` (`{ save: [{ name, from? }], delete: [name] }`) the
   * presets too. The server takes 20 changes in one request, all or nothing, so more go in turn: when a later request fails, the
   * earlier ones stay saved, and the error has them in `saved`. The change of presets goes with the last one, after every rule.
   * Resolves with every saved rule.
   */
  async saveAll(rules, presets) {
    const saved = []
    const room = presets ? SAVE_BATCH - 1 : SAVE_BATCH
    for (let at = 0; at < rules.length || (presets && at === 0); at += room) {
      const last = at + room >= rules.length
      const save = rules.slice(at, at + room)
      const answer = await request('/writing-rules', { method: 'PATCH', body: { ...(save.length > 0 ? { save } : {}), ...(presets && last ? { presets } : {}) } }).catch((failed) => {
        throw Object.assign(failed, { saved })
      })
      saved.push(...answer.saved)
    }
    return saved
  },

  /**
   * Tests rules on their own examples: `{ results, error }`, the results by rule id. Only with `judge` are the rules for an AI scored: by Jev.
   * Never throws: `error` is the first request that failed, and the results of the others are kept, because Jev's calls are counted.
   */
  async test(ids, { judge = false } = {}) {
    const batches = Array.from({ length: Math.ceil(ids.length / TEST_BATCH) }, (_, i) => ids.slice(i * TEST_BATCH, (i + 1) * TEST_BATCH))
    const answers = await Promise.allSettled(batches.map((batch) => request('/writing-rules/test', { method: 'POST', body: { ids: batch, judge } })))
    const results = answers.flatMap(({ value }) => value?.results ?? [])
    return { results: Object.fromEntries(results.map((result) => [result.rule_id, result])), error: answers.find(({ status }) => status === 'rejected')?.reason }
  },

  /** Deletes a rule of the user's own, or resets a default. */
  remove(id) {
    return request('/writing-rules', { method: 'PATCH', body: { delete: [id] } })
  }
}

export const tokensApi = {
  list() {
    return request('/tokens')
  },

  /** Returns `{ token, id, name, prefix, expires_at }`. The token is shown once. */
  create({ name, expires_in_days }) {
    return request('/tokens', { method: 'POST', body: { name, expires_in_days } })
  },

  revoke(id) {
    return request(`/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}

/** Connected apps: the signed-in user's OAuth grants (plan Task 7.8). */
export const grantsApi = {
  /** Returns `{ grants: [{ id, client_name, kind, redirect_host, resource, scope, created_at, last_used_at, revoked_at }] }`. */
  list() {
    return request('/grants')
  },

  revoke(id) {
    return request(`/grants/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}

/** The changelog (settings-menu.md M14): `{ entries, next }`, newest first. Pass `next` as `before` for older entries. */
export const changelogApi = {
  list({ before } = {}) {
    const query = before ? `?limit=20&before=${encodeURIComponent(before)}` : '?limit=20'
    return request(`/changelog${query}`)
  }
}
