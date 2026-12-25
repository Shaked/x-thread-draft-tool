import { query, transaction } from '../db.js'
import { HttpError, json, readJson, readOptionalJson } from '../http.js'
import { requireUser } from '../session.js'
import { canonicalId, openDraft, plainHash, plainHashes, postHashes, readValues, sealDraft, sealerFor } from '../data-keys.js'
import { looksSealed } from '../data-crypto.js'
import { redactForViewAs } from '../view-as-redact.js'
import { LABEL_COPIED, LABEL_PUBLISHED, actorOf } from '../revision-actor.js'
import { deleteBlobUrls } from '../blob.js'
import { outline, readablePosts, summarize } from '../draft-stats.js'
import { imageUrlsFrom, isOwnedBlobUrl } from '../draft-images.js'
import { linkOrigin, signPosts } from '../image-links.js'
import { exportAsFormattedText, exportAsJSON, exportAsNumberedText, exportAsPlainText } from '../../src/utils/exportFormats.js'
import { xLength } from '../../src/utils/xLength.js'
import { isTweetUrl } from '../tweet-url.js'
import { bodyIsSealed, checkedImages, checkUniqueIds, isBrowser, lockedPosts, lockedTitle, PRIVATE_LINK_CREATE, refuseLocked, requireBrowserForSealed, shownDraft } from '../locked-drafts.js'
import { allowLongOf, checkPostsLong, longPostMessage } from '../long-posts.js'
import { mayHaveLocked, publicKeyOf, sealPost, sealTitle, sealsForCaller } from '../sealed-writes.js'
import { PUBLISHED_ERROR } from './draft-edits.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const COLUMNS = 'id, user_id, title, posts, is_published, published_at, created_at, updated_at, version, locked'
const POST_TEXT_MAX = 280
const MAX_SEALED_POSTS = 200
const EMPTY_POST = () => ({ id: crypto.randomUUID(), text: '', images: [], embeddedTweet: null })

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value)
}

function requireObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Body must be a JSON object')
  }
  return body
}

/** A new plain value that looks like a sealed one is refused (H13a2): a stored look-alike could be read as sealed. */
export function notSealedLooking(value) {
  if (looksSealed(value)) throw new HttpError(400, 'This text cannot be saved')
  return value
}

export function validTitle(title) {
  if (typeof title !== 'string' || title.length > 500) {
    throw new HttpError(400, 'title must be a string of at most 500 characters')
  }
  return notSealedLooking(title)
}

const POST_KEYS = new Set(['id', 'text', 'images', 'embeddedTweet'])
// Drafts made by MCP create_thread_from_text before #677 store the splitter's `chars` count in every post, and clients send
// posts back as loaded. It is accepted and dropped, so the draft keeps working; it is not part of the post (nothing reads it).

/** The one post parser of a plain draft: title-free shape of every post. Returns new posts; the body is never changed. */
export function validPosts(posts) {
  if (!Array.isArray(posts)) throw new HttpError(400, 'posts must be an array')
  const isPost = (post) => post !== null && typeof post === 'object' && !Array.isArray(post) && typeof post.id === 'string'
  if (!posts.every(isPost)) throw new HttpError(400, 'each post must be an object with a string id')
  const checked = posts.map((post) => {
    const { chars, ...rest } = post // legacy `chars` is dropped from the copy
    void chars
    // Any other key would be stored as it is, outside what a later step seals (and what the leak scan covers).
    if (Object.keys(rest).some((key) => !POST_KEYS.has(key))) throw new HttpError(400, 'unknown post field: a post has id, text, images and embeddedTweet')
    if (rest.text !== undefined && (typeof rest.text !== 'string' || rest.text.length > 4000)) throw new HttpError(400, 'text must be a string of at most 4000 characters')
    if (rest.embeddedTweet !== undefined && rest.embeddedTweet !== null && typeof rest.embeddedTweet !== 'string') throw new HttpError(400, 'embeddedTweet must be a string or null')
    notSealedLooking(rest.text)
    notSealedLooking(rest.embeddedTweet)
    return rest.images === undefined ? rest : { ...rest, images: checkedImages(rest.images, true) }
  })
  return checkUniqueIds(checked)
}

/** The stored text of each post of one draft, by post id; empty for a missing or foreign draft (the write then answers 404). */
async function storedTexts(session, id) {
  if (!isUuid(id)) return new Map()
  const { rows } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [id, session.uid])
  const draft = rows[0] ? await openDraft(session, rows[0]) : null
  return new Map((Array.isArray(draft?.posts) ? draft.posts : []).map((post) => [post.id, post.text]))
}

export function notFound() {
  return new HttpError(404, 'Draft not found')
}

function shareLinkNotFound() {
  return new HttpError(404, 'Share link not found')
}

/**
 * The If-Match precondition of a request (RFC 9110): null when absent, { any: true } for `*`,
 * { version, weak } for one entity tag such as "3" or W/"3". Anything else is a 400.
 */
export function ifMatchOf(request) {
  const header = request.headers.get('if-match')
  if (header === null) return null
  const value = header.trim()
  if (value === '*') return { any: true }
  const match = value.match(/^(W\/)?"(\d+)"$/)
  if (!match) throw new HttpError(400, 'If-Match must be * or the draft version as an entity tag, for example "3"')
  return { version: Number(match[2]), weak: Boolean(match[1]) }
}

/** Writes need the strong comparison: a weak tag never matches. */
export const preconditionHolds = (expected, version) => expected === null || expected.any === true || (!expected.weak && expected.version === version)

export const etagHeaders = (version) => ({ etag: `"${version}"` })

/** A stale If-Match: nothing written. The current draft, as `session` may see it, is in the answer, so the client needs no extra read. */
export const staleResponse = (session, draft) =>
  json({ error: 'The draft changed since you read it', version: draft.version, draft: shownDraft(session, draft) }, 412, etagHeaders(draft.version))

/**
 * The If-Match tag a write checks in its WHERE: null for no check (no header, or `*`), -1 for a tag
 * that never matches a version (a weak tag, or a number beyond int range), else the version.
 */
export function tagOf(expected) {
  if (expected === null || expected.any === true) return null
  return expected.weak || !(Number.isSafeInteger(expected.version) && expected.version <= 2147483647) ? -1 : expected.version
}

/**
 * The loop of the PATCH routes (plan P6, P7). `write()` runs the one UPDATE and resolves to its row,
 * or undefined when it changed nothing. `answer(last)` reads the draft after such a write: it returns
 * the answer, throws, or returns undefined to ask for another try. `last` is true when no try is left:
 * a tag was sent, or this was the third try. Without a tag the UPDATE is retried, never a 412.
 * PGlite cannot reproduce the race behind the retry.
 */
/**
 * #405: the MCP edit tools show what an edit changed. A one-post PATCH that wrote puts the post's text and the draft
 * version from before it on its Response under this key; the JSON body is the same as without it.
 */
export const PREVIOUS_POST = Symbol('previous post')

async function writeOrAnswer(session, tag, write, answer, { postId } = {}) {
  for (let attempt = 1; ; attempt++) {
    const row = await write()
    if (row) {
      // A write may also return `previous` (#405). It stays off the JSON: only an in-process caller reads it.
      const { previous, ...written } = row
      const draft = await openDraft(session, written)
      const response = json({ draft: shownDraft(session, draft) }, 200, etagHeaders(draft.version))
      if (previous) {
        const at = (field) => ({ userId: session.uid, draftId: draft.id, postId, field })
        const [text, embeddedTweet] = await readValues(session, [[previous.text, at('text')], [previous.embeddedTweet, at('embeddedTweet')]])
        response[PREVIOUS_POST] = { ...previous, text, ...(previous.embeddedTweet !== undefined ? { embeddedTweet } : {}) }
      }
      return response
    }
    const response = await answer(tag !== null || attempt >= 3)
    if (response) return response
  }
}

/** POST /api/drafts/:id/duplicate: same copy the editor's Duplicate button makes. */
async function duplicateDraft({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const { rows: sourceRows } = await query(
    `select title, posts, locked from drafts where id = $1 and user_id = $2`,
    [params.id, session.uid]
  )
  if (!sourceRows[0]) throw notFound()
  // New draft and post ids would break every seal (#394): the browser duplicates a locked draft.
  refuseLocked(sourceRows[0], 'This draft is locked. Duplicate it in the browser.')
  const source = await openDraft(session, { id: canonicalId(params.id), ...sourceRows[0] })
  const posts = Array.isArray(source.posts) ? source.posts.map((post) => ({ ...post, id: crypto.randomUUID() })) : []
  const actor = actorOf(session)
  // H13b: the copy has new draft and post ids, so every value is sealed again for them; no sealed string is reused.
  const id = crypto.randomUUID()
  const copy = await sealDraft(await sealerFor(session), session.uid, id, { title: `${source.title || 'Untitled'} (copy)`, posts: posts.length ? posts : [EMPTY_POST()] })
  const { rows } = await query(
    // #400: the source is locked again, waiting for a lock in progress: a lock after the read leaves no plain copy.
    `insert into drafts (user_id, title, posts, last_actor_kind, last_actor_name, last_label, id, rules_preset) select $1, $2, $3::jsonb, $4, $5, $6, $8, s.rules_preset
      from (select rules_preset from drafts where id = $7 and user_id = $1 and not locked for share) s returning ${COLUMNS}`,
    [session.uid, copy.title, JSON.stringify(copy.posts), actor.kind, actor.name, LABEL_COPIED, params.id, id]
  )
  if (!rows[0]) throw new HttpError(409, 'This draft is locked. Duplicate it in the browser.')
  return json({ draft: await openDraft(session, rows[0]) }, 201, etagHeaders(rows[0].version))
}

/** GET /api/drafts/:id/export?format=json|text|formatted (owner only, like GET by id). */
async function exportDraft({ request, url, params }) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  const format = url.searchParams.get('format') ?? 'json'
  const { rows } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [params.id, session.uid])
  if (!rows[0]) throw notFound()
  refuseLocked(rows[0], 'This draft is locked. Export it in the browser.')
  const draft = await openDraft(session, rows[0])
  // Private images leave as signed links that live 10 minutes (#387): the bare private address opens for nobody.
  const posts = signPosts(Array.isArray(draft.posts) ? draft.posts : [], linkOrigin(request), session.uid)
  if (format === 'json') {
    return new Response(exportAsJSON({ title: draft.title, posts }), {
      headers: { 'content-type': 'application/json; charset=utf-8' }
    })
  }
  if (format === 'text' || format === 'formatted') {
    const numbered = url.searchParams.get('numbered') === 'true'
    const body =
      format === 'text' ? (numbered ? exportAsNumberedText(posts) : exportAsPlainText(posts)) : exportAsFormattedText(posts)
    return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }
  throw new HttpError(400, 'format must be json, text or formatted')
}

/**
 * The URLs (of `urls`) that a draft of `uid` still uses, answered by the database: one statement,
 * no draft's posts leave it. A URL that appears anywhere in a post's JSON counts as used (images
 * or plain text), so a file is never deleted by mistake. The URL is compared in its JSON-escaped
 * form (jsonb text escapes quotes, backslashes and control characters). A kept revision (#666) counts
 * too: a URL in any saved version body of a draft of `uid` is used. `exceptDraftId` is left out (or null),
 * posts and versions both.
 */
export async function usedImageUrls(run, uid, urls, exceptDraftId) {
  if (urls.length === 0) return new Set()
  const { rows } = await run(
    `with wanted as (
        select u.url, substr(to_jsonb(u.url)::text, 2, length(to_jsonb(u.url)::text) - 2) as needle
          from unnest($2::text[]) as u(url)
     )
     select w.url from wanted w
      where exists (select 1 from drafts d where d.user_id = $1
                     and ($3::uuid is null or d.id <> $3::uuid)
                     and strpos(d.posts::text, w.needle) > 0)
         or exists (select 1 from draft_post_versions v join drafts d on d.id = v.draft_id
                     where d.user_id = $1
                       and ($3::uuid is null or d.id <> $3::uuid)
                       and strpos(v.body::text, w.needle) > 0)`,
    [uid, urls, exceptDraftId]
  )
  return new Set(rows.map((row) => row.url))
}

/**
 * Blob URLs that may be deleted with this draft: only the owner's own objects, and never an
 * object that another draft of the same owner still references (duplicates share URLs).
 */
async function deletableImageUrls(run, uid, id, posts) {
  const owned = imageUrlsFrom(posts).filter((url) => isOwnedBlobUrl(url, uid))
  const used = await usedImageUrls(run, uid, owned, id)
  return owned.filter((url) => !used.has(url))
}

/**
 * `mark_count` (docs/plans/draft-marks.md Task 8): the open marks of each draft, only while the marks flag is on for the caller (null
 * otherwise, and the key is left out). The flag is read once for the whole list (its subquery names only $1); the count is one aggregate
 * per listed draft on the draft_marks index, in the same statement, so the list still runs one statement. A locked draft holds no mark (I4),
 * and counts 0 even so (`not drafts.locked`, as `has_marks` checks).
 */
const MARK_COUNT = `case when (select ${flagValueSql('off')} from users u ${flagJoin('marks')} where u.id = $1) = 'on'
    then (select count(*)::int from draft_marks m where m.draft_id = drafts.id and not drafts.locked) end as mark_count`

/** A list row without a null `mark_count` (the flag is off): the answer then stays as it was before marks. */
const withoutNullCount = ({ mark_count: count, ...row }) => (count === null ? row : { ...row, mark_count: count })

/**
 * GET /api/drafts?published=true|false&limit=1..200 (default 100). view=summary returns counts per
 * draft instead of the posts (server/draft-stats.js); without view the answer is the full drafts.
 * With the marks flag on, each draft also has `mark_count` (view-as sees it too: it is a count).
 */
async function listDrafts({ request, url }) {
  const session = await requireUser(request)
  const flag = url.searchParams.get('published')
  if (flag !== 'true' && flag !== 'false') throw new HttpError(400, 'published must be true or false')
  const published = flag === 'true'
  const limitParam = url.searchParams.get('limit') ?? '100'
  const limit = Number(limitParam)
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, 'limit must be from 1 to 200')
  const view = url.searchParams.get('view')
  if (view !== null && view !== 'summary') throw new HttpError(400, 'view must be summary')
  const order = published ? 'published_at desc' : 'updated_at desc'
  const { rows: found } = await query(
    `select ${COLUMNS}, ${MARK_COUNT} from drafts where user_id = $1 and is_published = $2 order by ${order} limit $3`,
    [session.uid, published, limit]
  )
  const rows = found.map(withoutNullCount)
  const shown = redactForViewAs(session, 'list', rows)
  if (shown !== rows) return json({ drafts: shown })
  const drafts = (await Promise.all(rows.map((row) => openDraft(session, row)))).map((row) => shownDraft(session, row))
  if (view === 'summary') return json({ drafts: drafts.map(summarize) })
  // Private images leave as signed links, as in GET /drafts/:id (#786): the bare private address opens for nobody.
  return json({ drafts: drafts.map((row) => (row.locked ? row : { ...row, posts: signPosts(readablePosts(row.posts), linkOrigin(request), session.uid) })) })
}

/**
 * POST /api/drafts { locked: true, id, title?, posts } (#394): a locked draft, from the browser only. The browser picks the
 * id, since every seal is bound to it. One INSERT, made only when the user has a key; an id that exists is a 409.
 */
async function createLockedDraft(session, body) {
  requireBrowserForSealed(session)
  if (!isUuid(body.id)) throw new HttpError(400, 'id must be a new draft id (a UUID) for a locked draft')
  const title = lockedTitle(body.title ?? null)
  const posts = lockedPosts(body.posts).map((post) => ({ images: [], ...post }))
  return insertLocked(session, canonicalId(body.id), title, posts)
}

/**
 * POST /api/drafts { locked: true, title?, posts? } from an AI app or an API token (#394 PR B): plain text, sealed here to
 * the user's public key before anything is stored. The server picks the draft id; the long-post rule (#719) runs on the
 * plain text first. Images are added later with POST /drafts/:id/images, which seals the file.
 */
async function createSealedDraft(session, body) {
  if (body.id !== undefined) throw new HttpError(400, 'id is chosen by the server for a locked draft that an app creates')
  const title = body.title === undefined ? '' : validTitle(body.title)
  const plain = body.posts === undefined ? [EMPTY_POST()] : validPosts(body.posts)
  // Each post costs one key agreement to seal: a cap keeps one request from making the server seal without end.
  if (plain.length > MAX_SEALED_POSTS) throw new HttpError(400, `A locked draft is created with at most ${MAX_SEALED_POSTS} posts; add more with add_post.`)
  if (plain.some((post) => Array.isArray(post.images) && post.images.length > 0)) {
    throw new HttpError(400, 'Images are added to a locked draft one by one with a URL (POST /drafts/:id/images, add_image_from_url).')
  }
  await checkPostsLong(session, body, plain)
  const id = crypto.randomUUID()
  const key = await publicKeyOf(session.uid)
  const sealed = await Promise.all(plain.map(async (post) => ({ id: post.id, ...(await sealPost(key, id, post.id, post.text ?? '', post.embeddedTweet ?? null)), images: [] })))
  return insertLocked(session, id, await sealTitle(key, id, title), lockedPosts(sealed))
}

/** One INSERT of a locked draft, made only when the user has a key; an id that exists is a 409. */
async function insertLocked(session, id, title, posts) {
  const actor = actorOf(session)
  const { rows } = await query(
    `insert into drafts (id, user_id, title, posts, locked, last_actor_kind, last_actor_name)
     select $1, $2, $3, $4::jsonb, true, $5, $6 where exists (select 1 from user_keys where user_id = $2)
     on conflict (id) do nothing returning ${COLUMNS}`,
    [id, session.uid, title, JSON.stringify(posts), actor.kind, actor.name]
  )
  if (!rows[0]) {
    const { rows: keys } = await query('select 1 from user_keys where user_id = $1', [session.uid])
    throw new HttpError(409, keys[0] ? 'A draft with this id already exists.' : 'Turn on private drafts first.')
  }
  return json({ draft: shownDraft(session, rows[0]) }, 201, etagHeaders(rows[0].version))
}

/** POST /api/drafts */
async function createDraft({ request }) {
  const session = await requireUser(request)
  const body = requireObject(await readJson(request))
  if (body.locked !== undefined && typeof body.locked !== 'boolean') throw new HttpError(400, 'locked must be true or false')
  if (body.locked === true) return sealsForCaller(session) ? createSealedDraft(session, body) : createLockedDraft(session, body)
  if (bodyIsSealed(body, isBrowser(session))) throw new HttpError(400, 'This draft is not locked: send plain text.')
  if (body.id !== undefined) throw new HttpError(400, 'id is chosen by the server for a draft that is not locked')
  const title = body.title === undefined ? '' : validTitle(body.title)
  const posts = body.posts === undefined ? [EMPTY_POST()] : validPosts(body.posts)
  await checkPostsLong(session, body, posts)
  const actor = actorOf(session)
  // H13b: the id is chosen here, since every sealed value is bound to it.
  const id = crypto.randomUUID()
  const stored = await sealDraft(await sealerFor(session), session.uid, id, { title, posts })
  const { rows } = await query(
    `insert into drafts (id, user_id, title, posts, last_actor_kind, last_actor_name) values ($1, $2, $3, $4::jsonb, $5, $6) returning ${COLUMNS}`,
    [id, session.uid, stored.title, JSON.stringify(stored.posts), actor.kind, actor.name]
  )
  return json({ draft: await openDraft(session, rows[0]) }, 201, etagHeaders(rows[0].version))
}

/**
 * #360: the version the client already holds, from If-None-Match. Only one strong entity tag such as "3"
 * counts. No header, `*`, a weak tag, a list or a malformed value give null: the draft is sent.
 */
function ifNoneMatchVersion(request) {
  const match = (request.headers.get('if-none-match') ?? '').trim().match(/^"(0|[1-9]\d*)"$/)
  const version = match ? Number(match[1]) : NaN
  return Number.isSafeInteger(version) && version <= 2147483647 ? version : null
}

/** Every column but version, each null when the draft is unchanged: one statement, no posts back when unchanged. */
const UNLESS_UNCHANGED = ['id', 'user_id', 'title', 'posts', 'is_published', 'published_at', 'created_at', 'updated_at', 'locked']
  .map((column) => `case when version = $3::int then null else ${column} end as ${column}`)
  .join(', ')

/**
 * `has_marks` (docs/plans/draft-marks.md section 5): true when the marks flag is on for the owner, the draft is not locked and it has an
 * open mark. A scalar subquery in the same statement, not a join: the statement names `id`, `title` and the dates without a table and
 * `users` has columns of the same names. null when unchanged, like the columns above.
 */
const HAS_MARKS = `case when version = $3::int then null else (select (${flagValueSql('off')} = 'on') and not drafts.locked
    and exists (select 1 from draft_marks m where m.draft_id = drafts.id) from users u ${flagJoin('marks')} where u.id = drafts.user_id) end as has_marks`

/**
 * GET /api/drafts/:id: owner only. Another user, or nobody (401), never reads a draft by id.
 * With If-None-Match of the current version it answers 304 with no body (#360, the editor's cheap check).
 */
async function getDraft({ request, params }) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  const known = ifNoneMatchVersion(request)
  const { rows } = await query(
    `select version, (version = $3::int) as unchanged, ${UNLESS_UNCHANGED}, ${HAS_MARKS} from drafts where id = $1 and user_id = $2`,
    [params.id, session.uid, known]
  )
  if (!rows[0]) throw notFound()
  const { unchanged, has_marks: hasMarks, ...found } = rows[0]
  if (unchanged) return new Response(null, { status: 304, headers: { ...etagHeaders(found.version), 'cache-control': 'no-store' } })
  const draft = await openDraft(session, found)
  if (draft.locked) return json({ draft: shownDraft(session, draft) }, 200, etagHeaders(draft.version))
  const posts = readablePosts(draft.posts)
  return json({ draft: { ...draft, posts, post_count: Array.isArray(posts) ? posts.length : 0 }, has_marks: hasMarks === true }, 200, etagHeaders(draft.version))
}

/** GET /api/drafts/:id/outline: owner only. Counts and a preview per post, not the full text; counts only while viewing as. */
async function getDraftOutline({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const { rows } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [params.id, session.uid])
  if (!rows[0]) throw notFound()
  if (session.viewAs) return json({ draft: redactForViewAs(session, 'outline', rows[0]) })
  return json({ draft: outline(shownDraft(session, await openDraft(session, rows[0])), { withImages: true }) })
}

/**
 * The posts as a read gives them, as SQL (#657): a blank or missing embed is null, so comparing with this
 * form makes a read-back save with no edit a no-op. Same rule as readablePosts in server/draft-stats.js.
 */
const READABLE_POSTS = (expr) => `coalesce((select jsonb_agg(
    case when jsonb_typeof(p.value) = 'object' then p.value || jsonb_build_object('embeddedTweet', case
      when jsonb_typeof(p.value->'embeddedTweet') = 'string' and p.value->>'embeddedTweet' ~ '^\\s*$' then 'null'::jsonb
      when p.value->'embeddedTweet' is null or jsonb_typeof(p.value->'embeddedTweet') = 'null' then 'null'::jsonb
      else p.value->'embeddedTweet' end)
    else p.value end order by p.ordinality)
  from jsonb_array_elements(case when jsonb_typeof(${expr}) = 'array' then ${expr} else '[]'::jsonb end) with ordinality as p(value, ordinality)), '[]'::jsonb)`

/**
 * The sent posts ($4) merged into the stored ones, as SQL (#660): a sent post whose id a stored post has
 * (the first, as findIndex picks) is `stored || sent`, so a key the sent post leaves out keeps its stored
 * value and an explicit value (null, [], "") wins. A post with a new id gets the empty defaults first.
 * The result has the order of the sent array; stored posts that were not sent are gone. It reads
 * drafts.posts, so the UPDATE and the replay check stay one statement on the newest row.
 */
const MERGED_POSTS = `coalesce((select jsonb_agg(
    coalesce((select o.p from jsonb_array_elements(case when jsonb_typeof(drafts.posts) = 'array' then drafts.posts else '[]'::jsonb end) with ordinality as o(p, ord)
               where o.p->'id' = n.p->'id' order by o.ord limit 1),
             case when drafts.locked then '{"images":[]}'::jsonb else '{"text":"","images":[],"embeddedTweet":null}'::jsonb end) || n.p
    order by n.ord)
  from jsonb_array_elements($4::jsonb) with ordinality as n(p, ord)), '[]'::jsonb)`

/**
 * PATCH /api/drafts/:id: owner only; a non-owner gets 404 and the row is untouched. One UPDATE
 * that re-checks its WHERE on the newest row. Each sent post is merged into the stored post with its id (MERGED_POSTS).
 * Sending what the draft already holds is a 200 with no write (a replay); a
 * stale If-Match is a 412 with no write. A published draft is a 409 with no write (#952), whatever the tag or the body.
 */
async function updateDraft({ request, params }) {
  const session = await requireUser(request)
  const body = requireObject(await readJson(request))
  if (body.title === undefined && body.posts === undefined) {
    throw new HttpError(400, 'Nothing to update')
  }
  // #394: a sealed body is written only to a locked draft, a plain one only to a draft that is not locked. The UPDATE checks
  // the row's `locked` against it, so the check and the write are one statement.
  const sealed = bodyIsSealed(body, isBrowser(session))
  if (sealed) requireBrowserForSealed(session)
  // #394 PR B: an app's plain text for a locked draft goes to the seal before any query that would carry it.
  const lockedRow = sealed ? null : await lockedRowFor(session, params.id)
  if (lockedRow) return sealedTitleWrite(session, lockedRow.id, body, tagOf(ifMatchOf(request)))
  const sentTitle = body.title === undefined ? null : sealed ? lockedTitle(body.title) : validTitle(body.title)
  const checked = body.posts === undefined ? null : sealed ? lockedPosts(body.posts) : validPosts(body.posts)
  if (checked && !sealed) await checkPostsLong(session, body, checked, () => storedTexts(session, params.id))
  const actor = actorOf(session)
  if (!isUuid(params.id)) throw notFound()
  // H13b: plain text is sealed before the write. In SQL, a field whose MAC is unchanged keeps its stored string
  // (draft_keep_value, draft_keep_posts), so a replay still writes nothing and the trigger sees no change.
  // An old plain field is kept the same way, by a hash of the sent text (draft_keep_value, draft_keep_posts; migration 021).
  const sealer = sealed ? null : await sealerFor(session)
  const toStore = sealed ? { title: sentTitle, posts: checked } : await sealDraft(sealer, session.uid, canonicalId(params.id), { title: sentTitle, posts: checked })
  const title = toStore.title
  const posts = toStore.posts === null ? null : JSON.stringify(toStore.posts)
  const titleHash = plainHash(sealer, sentTitle)
  const hashes = JSON.stringify(postHashes(sealer, checked))
  const tag = tagOf(ifMatchOf(request))

  // Without a tag the UPDATE can skip the row because the body looked like a replay, then another
  // write lands before the SELECT and the SELECT sees a real change (see writeOrAnswer).
  return writeOrAnswer(
    session,
    tag,
    async () =>
      (
        await query(
          `update drafts
            set title = coalesce(draft_keep_value(title, $3, $9), title),
                posts = case when $4::jsonb is null then posts else draft_keep_posts(posts, ${MERGED_POSTS}, $10::jsonb) end,
                version = version + 1,
                updated_at = now(),
                last_actor_kind = $6, last_actor_name = $7
          where id = $1 and user_id = $2
            and not (($3::text is null or title = draft_keep_value(title, $3::text, $9)) and ($4::jsonb is null or jsonb_typeof(posts) = 'array' and ${READABLE_POSTS('posts')} = ${READABLE_POSTS(`draft_keep_posts(posts, ${MERGED_POSTS}, $10::jsonb)`)}))
            and ($5::int is null or version = $5::int)
            and locked = $8::boolean
            and not is_published
          returning ${COLUMNS}`,
          [params.id, session.uid, title, posts, tag, actor.kind, actor.name, sealed, titleHash, hashes]
        )
      ).rows[0],
    async (last) => {
      // No write: not the owner, the other format, a replay, or a stale tag. This statement never writes.
      const { rows: found } = await query(
        `select ${COLUMNS},
                ($3::text is null or title = draft_keep_value(title, $3::text, $5)) as same_title,
                ($4::jsonb is null or jsonb_typeof(posts) = 'array' and ${READABLE_POSTS('posts')} = ${READABLE_POSTS(`draft_keep_posts(posts, ${MERGED_POSTS}, $6::jsonb)`)}) as same_posts
           from drafts where id = $1 and user_id = $2`,
        [params.id, session.uid, title, posts, titleHash, hashes]
      )
      if (!found[0]) throw notFound()
      // #952: a published draft is read-only for every client. Before the replay check: a replay of an earlier save is a 409 too.
      if (found[0].is_published) throw new HttpError(409, PUBLISHED_ERROR)
      const { same_title: sameTitle, same_posts: samePosts, ...stored } = found[0]
      refuseFormat(stored, sealed)
      const draft = await openDraft(session, stored)
      if (sameTitle && samePosts) return json({ draft: shownDraft(session, draft) }, 200, etagHeaders(draft.version))
      return last ? staleResponse(session, draft) : undefined
    }
  )
}

/**
 * The draft row when `session` is a caller whose plain text the server seals (an app or a token) and the draft is locked;
 * else null. The query holds no text: a sealed write must run no query that carries the plain text (#394 PR B). A user with
 * no key has no locked draft: no query at all (the query budget of update_post stays 2).
 */
async function lockedRowFor(session, id) {
  if (!mayHaveLocked(session) || !isUuid(id)) return null
  const { rows } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [id, session.uid])
  return rows[0]?.locked ? rows[0] : null
}

/**
 * PATCH /api/drafts/:id { title } on a locked draft from an AI app or an API token (#394 PR B): the plain title is sealed
 * here and written in one UPDATE that re-checks `locked` and the If-Match. Posts go through the post routes instead.
 */
async function sealedTitleWrite(session, id, body, tag) {
  if (body.posts !== undefined) {
    throw new HttpError(400, 'This draft is locked: change its posts with update_post, add_post, move_post and remove_post (or the post routes). Nothing was changed.')
  }
  const title = await sealTitle(await publicKeyOf(session.uid), id, validTitle(body.title))
  const actor = actorOf(session)
  const { rows } = await query(
    `update drafts set title = $3, version = version + 1, updated_at = now(), last_actor_kind = $5, last_actor_name = $6
      where id = $1 and user_id = $2 and locked and not is_published and ($4::int is null or version = $4::int)
     returning ${COLUMNS}`,
    [id, session.uid, title, tag, actor.kind, actor.name]
  )
  if (rows[0]) return json({ draft: shownDraft(session, rows[0]) }, 200, etagHeaders(rows[0].version))
  const { rows: found } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [id, session.uid])
  if (!found[0]) throw notFound()
  if (found[0].is_published) throw new HttpError(409, PUBLISHED_ERROR) // #952
  refuseFormat(found[0], true)
  return staleResponse(session, found[0])
}

/** The 400 of a write in the wrong format (#394): plain text for a locked draft, or a sealed value for a draft that is not locked. */
function refuseFormat(draft, sealed) {
  if (draft.locked && !sealed) throw new HttpError(400, 'This draft is locked: its text is sealed in the browser. Nothing was changed.')
  if (!draft.locked && sealed) throw new HttpError(400, 'This draft is not locked: send plain text.')
}

/**
 * #661, #719: text over 280 as X counts it is kept when the caller sent allow_long: true. Without it, only an edit of a
 * post that is already over 280 to a text that is not longer is accepted. One extra select, run only for such text. A missing
 * draft, post, a published draft or a stale tag fall through to the normal flow, so 404, 409 and 412 stay as they are.
 */
async function checkLongText(session, params, text, tag) {
  const sent = xLength(text)
  const { rows } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [params.id, session.uid])
  if (!rows[0] || rows[0].locked || rows[0].is_published || (tag !== null && rows[0].version !== tag)) return
  const draft = await openDraft(session, rows[0])
  const stored = Array.isArray(draft.posts) ? draft.posts.find((post) => post.id === params.postId) : undefined
  if (!stored) return
  const current = xLength(typeof stored.text === 'string' ? stored.text : '')
  if (current <= POST_TEXT_MAX || sent > current) throw new HttpError(400, longPostMessage(sent))
}

// The post with id $3, and its index: the first post with the id is the one changed, as findIndex does.
const POST = `(select e.p from jsonb_array_elements(case when jsonb_typeof(posts) = 'array' then posts else '[]'::jsonb end) with ordinality e(p, ord)
                where e.p->'id' = to_jsonb($3::text) order by e.ord limit 1)`
const INDEX = `(select (e.ord - 1)::text from jsonb_array_elements(case when jsonb_typeof(posts) = 'array' then posts else '[]'::jsonb end) with ordinality e(p, ord)
                 where e.p->'id' = to_jsonb($3::text) order by e.ord limit 1)`

/**
 * PATCH /api/drafts/:id/posts/:postId on a locked draft from an AI app or an API token (#394 PR B). The server cannot read
 * the post, so the text replaces the whole post: text and embedded tweet (omitted is cleared); images stay. The long-post
 * rule (#719, #661) runs on the plain text before sealing, against the stored `xlen`. One UPDATE re-checks the rest.
 */
async function sealedPostWrite(session, draft, params, body, tag) {
  if (body.text === undefined) throw new HttpError(400, 'This draft is locked: send the whole text of the post (and embeddedTweet, or it is cleared). Nothing was changed.')
  if (draft.is_published) throw new HttpError(409, 'This draft is published. Duplicate it to edit.')
  const stored = Array.isArray(draft.posts) ? draft.posts.find((post) => post?.id === params.postId) : undefined
  if (!stored) throw new HttpError(404, 'Post not found in this draft')
  const sent = xLength(body.text)
  const current = Number.isInteger(stored.xlen) ? stored.xlen : 0
  if (sent > POST_TEXT_MAX && !allowLongOf(body) && (current <= POST_TEXT_MAX || sent > current)) throw new HttpError(400, longPostMessage(sent))
  const fields = await sealPost(await publicKeyOf(session.uid), draft.id, params.postId, body.text, body.embeddedTweet ?? null)
  const actor = actorOf(session)
  const { rows } = await query(
    `update drafts
        set posts = jsonb_set(posts, array[${INDEX}], ${POST} || $4::jsonb), version = version + 1, updated_at = now(),
            last_actor_kind = $6, last_actor_name = $7
      where id = $1 and user_id = $2 and not is_published and locked and ${POST} is not null and ($5::int is null or version = $5::int)
     returning ${COLUMNS}`,
    [draft.id, session.uid, params.postId, JSON.stringify(fields), tag, actor.kind, actor.name]
  )
  if (rows[0]) return json({ draft: shownDraft(session, rows[0]) }, 200, etagHeaders(rows[0].version))
  // Changed in between: read again, so a 404, 409 or 412 answers as it would have.
  const { rows: found } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [draft.id, session.uid])
  if (!found[0]) throw notFound()
  if (found[0].is_published) throw new HttpError(409, 'This draft is published. Duplicate it to edit.')
  if (!Array.isArray(found[0].posts) || !found[0].posts.some((post) => post?.id === params.postId)) throw new HttpError(404, 'Post not found in this draft')
  return staleResponse(session, found[0])
}

/**
 * PATCH /api/drafts/:id/posts/:postId: changes the text, the embedded tweet or both of one post, and returns the draft.
 * One UPDATE that re-checks its WHERE on the newest row (owner, not published, the post exists, a sent value
 * differs, the If-Match). Only the sent keys are written: the post is merged with a JSON patch, so its images and
 * every other post stay as they are. Sending what the post already has is a 200 with no write (a replay). A stale
 * If-Match is a 412 with no write.
 */
async function patchPostText({ request, params }) {
  const session = await requireUser(request)
  const body = requireObject(await readJson(request))
  const keys = Object.keys(body)
  const allowed = allowLongOf(body)
  if (keys.some((key) => key !== 'text' && key !== 'embeddedTweet' && key !== 'allow_long')) throw new HttpError(400, 'Only text and embeddedTweet can be changed here')
  const changed = keys.filter((key) => key !== 'allow_long')
  if (!changed.length) throw new HttpError(400, 'Give text, embeddedTweet or both')
  if (keys.includes('text') && (typeof body.text !== 'string' || body.text.length > 4000)) {
    throw new HttpError(400, 'text must be a string of at most 4000 characters')
  }
  notSealedLooking(body.text)
  if (keys.includes('embeddedTweet') && body.embeddedTweet !== null && !isTweetUrl(body.embeddedTweet)) {
    throw new HttpError(400, 'embeddedTweet must be null or a tweet link like https://x.com/name/status/123')
  }
  if (!isUuid(params.id)) throw notFound()
  const tag = tagOf(ifMatchOf(request))
  const lockedRow = await lockedRowFor(session, params.id)
  if (lockedRow) return sealedPostWrite(session, lockedRow, params, body, tag)
  if (keys.includes('text') && !allowed && xLength(body.text) > POST_TEXT_MAX) await checkLongText(session, params, body.text, tag)
  const actor = actorOf(session)
  // One JSON patch with only the sent keys: JSON null stays a JSON null (a bare NULL parameter would make jsonb_set
  // return NULL and erase the posts column).
  const plainPatch = Object.fromEntries(changed.map((key) => [key, body[key]]))
  // H13b: the patch is sealed; draft_keep_patch (migration 021) keeps the stored string of a field whose text is the same,
  // by its MAC (sealed) or by a hash of its text (an old plain post), so a replay is still no write.
  const sealer = await sealerFor(session)
  const sealedPost = (await sealDraft(sealer, session.uid, canonicalId(params.id), { posts: [{ id: params.postId, ...plainPatch }] })).posts[0]
  const sealedPatch = { ...sealedPost }
  delete sealedPatch.id
  const patch = JSON.stringify(sealedPatch)
  const hashes = JSON.stringify(plainHashes(sealer, plainPatch))

  // The post is found by its id and compared as JSON (POST, INDEX). Retries: see writeOrAnswer.
  return writeOrAnswer(
    session,
    tag,
    async () =>
      (
        await query(
          `update drafts
            set posts = jsonb_set(posts, array[${INDEX}], ${POST} || draft_keep_patch(${POST}, $4::jsonb, $8::jsonb)),
                version = version + 1,
                updated_at = now(),
                last_actor_kind = $6, last_actor_name = $7
          where id = $1 and user_id = $2 and not is_published and not locked
            and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(posts) = 'array' then posts else '[]'::jsonb end) e(p) where e.p->'id' = to_jsonb($3::text))
            and ${POST} is distinct from (${POST} || draft_keep_patch(${POST}, $4::jsonb, $8::jsonb))
            and ($5::int is null or version = $5::int)
          returning ${COLUMNS},
            -- #405: a sub-select here reads the row as this statement's snapshot saw it, before the write. When a newer
            -- row was written in between (no If-Match), previous.version + 1 is not the new version.
            (select json_build_object('version', d.version,
                      'text', (select e.p->>'text' from jsonb_array_elements(case when jsonb_typeof(d.posts) = 'array' then d.posts else '[]'::jsonb end) with ordinality e(p, ord)
                                where e.p->'id' = to_jsonb($3::text) order by e.ord limit 1),
                      'embeddedTweet', (select e.p->'embeddedTweet' from jsonb_array_elements(case when jsonb_typeof(d.posts) = 'array' then d.posts else '[]'::jsonb end) with ordinality e(p, ord)
                                where e.p->'id' = to_jsonb($3::text) order by e.ord limit 1))
               from drafts d where d.id = $1 and d.user_id = $2) as previous`,
          [params.id, session.uid, params.postId, patch, tag, actor.kind, actor.name, hashes]
        )
      ).rows[0],
    async (last) => {
      // No write: not the owner, published, no such post, a replay, or a stale tag. This statement never writes.
      const { rows: found } = await query(`select ${COLUMNS} from drafts where id = $1 and user_id = $2`, [params.id, session.uid])
      if (!found[0]) throw notFound()
      refuseFormat(found[0], false)
      const draft = await openDraft(session, found[0])
      if (draft.is_published) throw new HttpError(409, 'This draft is published. Duplicate it to edit.')
      const index = Array.isArray(draft.posts) ? draft.posts.findIndex((post) => post.id === params.postId) : -1
      if (index < 0) throw new HttpError(404, 'Post not found in this draft')
      if (changed.every((key) => draft.posts[index][key] === body[key])) return json({ draft }, 200, etagHeaders(draft.version))
      return last ? staleResponse(session, draft) : undefined
    },
    { postId: params.postId }
  )
}

/**
 * Deletes the files after the row change committed. True when some file could not be removed (the blob store or the
 * image ledger failed): the draft is gone or published all the same, and the answer says so (`images_not_deleted`).
 */
async function filesNotDeleted(urls) {
  if (urls.length === 0) return false
  try {
    return (await deleteBlobUrls(urls)) === false
  } catch (error) {
    console.error('[drafts] file delete failed', error)
    return true
  }
}

/**
 * POST /api/drafts/:id/publish: clears the draft's images from its posts and deletes their Blob
 * files. One transaction with the row locked. Publishing a published draft is a 200 with no write
 * (a replay); a stale If-Match is a 412 with no write. The files are deleted only after the commit,
 * so a rolled-back publish never loses an image. If a file cannot be deleted the publish still
 * succeeds and the answer has `images_not_deleted: true`.
 */
async function publishDraft({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const expected = ifMatchOf(request)
  const actor = actorOf(session)

  const { answer, doomed } = await transaction(async (q) => {
    const { rows: found } = await q(`select ${COLUMNS} from drafts where id = $1 and user_id = $2 for update`, [params.id, session.uid])
    if (!found[0]) throw notFound()
    const draft = await openDraft(session, found[0], q)
    if (draft.is_published) return { answer: () => json({ draft: shownDraft(session, draft) }, 200, etagHeaders(draft.version)), doomed: [] }
    if (!preconditionHolds(expected, draft.version)) return { answer: () => staleResponse(session, draft), doomed: [] }
    // A stored value that is not a list cannot be published; a PATCH with `posts: []` repairs it.
    if (!Array.isArray(found[0].posts)) throw new HttpError(400, 'This draft has no valid post list. Save an empty post list (posts: []) first, then publish.')
    const doomed = await deletableImageUrls(q, session.uid, params.id, draft.posts)
    // The stored posts (H13b: sealed strings stay as they are), with the images cleared.
    const cleaned = found[0].posts.map((post) => ({ ...post, images: [] }))
    const { rows } = await q(
      `update drafts
          set posts = $3::jsonb,
              is_published = true,
              published_at = now(),
              version = version + 1,
              updated_at = now(),
              last_actor_kind = $4, last_actor_name = $5, last_label = $6
        where id = $1 and user_id = $2
        returning ${COLUMNS}`,
      [params.id, session.uid, JSON.stringify(cleaned), actor.kind, actor.name, LABEL_PUBLISHED]
    )
    const shown = shownDraft(session, await openDraft(session, rows[0], q))
    return { answer: (extra) => json({ draft: shown, ...extra }, 200, etagHeaders(rows[0].version)), doomed }
  })
  return answer((await filesNotDeleted(doomed)) ? { images_not_deleted: true } : {})
}

/**
 * DELETE /api/drafts/:id: one transaction on the locked row. A stale If-Match is a 412 with no write (no header means no
 * check). The row is deleted and committed first; its files are removed after that. If a file cannot be removed the
 * draft is still deleted and the answer is `{ ok: true, images_not_deleted: true }`.
 */
async function deleteDraft({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const expected = ifMatchOf(request)

  const { answer, doomed } = await transaction(async (q) => {
    const { rows: found } = await q(`select ${COLUMNS} from drafts where id = $1 and user_id = $2 for update`, [params.id, session.uid])
    if (!found[0]) throw notFound()
    if (expected !== null && !preconditionHolds(expected, found[0].version)) {
      const draft = await openDraft(session, found[0], q)
      return { answer: () => staleResponse(session, draft), doomed: [] }
    }
    const doomed = await deletableImageUrls(q, session.uid, params.id, found[0].posts)
    await q('delete from drafts where id = $1 and user_id = $2', [params.id, session.uid])
    return { answer: (extra) => json({ ok: true, ...extra }), doomed }
  })
  return answer((await filesNotDeleted(doomed)) ? { images_not_deleted: true } : {})
}

const SHARE_TTL_MIN = 60
const SHARE_TTL_MAX = 604800
const SHARE_TTL_DEFAULT = 3600

/** The default lifetime of a new share link: SHARE_LINK_TTL_SECONDS when it is a valid number, else one hour. */
function defaultShareTtl() {
  const configured = Number(process.env.SHARE_LINK_TTL_SECONDS)
  return Number.isInteger(configured) && configured >= SHARE_TTL_MIN && configured <= SHARE_TTL_MAX ? configured : SHARE_TTL_DEFAULT
}

const SNAPSHOT_MAX = 1_000_000 // characters of the ciphertext
const B64URL = /^[A-Za-z0-9_-]+$/

/** A snapshot from the browser: { v: 1, n, c }, the nonce and the ciphertext in base64url. Shape only: the server cannot open it. */
function snapshotOf(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || value.v !== 1) throw new HttpError(400, 'snapshot must be { v: 1, n, c }')
  const { n, c } = value
  if (typeof n !== 'string' || n.length !== 16 || !B64URL.test(n) || typeof c !== 'string' || c.length < 22 || c.length > SNAPSHOT_MAX || !B64URL.test(c)) {
    throw new HttpError(400, 'snapshot must be { v: 1, n, c } with n and c in base64url')
  }
  return { v: 1, n, c }
}

/** The optional body of POST /drafts/:id/share-tokens. An empty body means the defaults. */
async function shareLinkOptions(request) {
  const body = await readOptionalJson(request)
  if (body === undefined) return { expiresIn: defaultShareTtl(), oneTime: true }
  requireObject(body)
  const expiresIn = body.expires_in === undefined ? defaultShareTtl() : body.expires_in
  if (!Number.isInteger(expiresIn) || expiresIn < SHARE_TTL_MIN || expiresIn > SHARE_TTL_MAX) {
    throw new HttpError(400, `expires_in must be a whole number of seconds from ${SHARE_TTL_MIN} to ${SHARE_TTL_MAX}`)
  }
  if (body.one_time !== undefined && typeof body.one_time !== 'boolean') throw new HttpError(400, 'one_time must be true or false')
  return { expiresIn, oneTime: body.one_time ?? true, snapshot: body.snapshot === undefined ? undefined : snapshotOf(body.snapshot) }
}

/**
 * POST /api/drafts/:id/share-tokens: a share link for the X-thread or agent link, or a reusable one.
 * Body (optional): { expires_in: 60..604800 seconds, one_time: true | false }.
 * A locked draft (#397): only the browser makes the link, with `snapshot` (the draft encrypted in the browser with a share key
 * that stays in the part of the link after #). Without it, or from any other caller, the answer is 409 and no link is made.
 */
async function createShareToken({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const { expiresIn, oneTime, snapshot } = await shareLinkOptions(request)
  if (snapshot !== undefined) return createLockedShareToken({ session, id: params.id, expiresIn, oneTime, snapshot })
  const { rows } = await query(
    `insert into share_tokens (draft_id, created_by, one_time, expires_at)
     select $1::uuid, $2::uuid, $3::boolean, now() + ($4::integer * interval '1 second')
      where exists (select 1 from drafts where id = $1::uuid and user_id = $2::uuid and not locked)
     returning token, expires_at, one_time`,
    [params.id, session.uid, oneTime, expiresIn]
  )
  if (!rows[0]) {
    const { rows: found } = await query('select locked from drafts where id = $1 and user_id = $2', [params.id, session.uid])
    refuseLocked(found[0], PRIVATE_LINK_CREATE)
    throw notFound()
  }
  return json({ token: rows[0].token, expires_at: rows[0].expires_at, one_time: rows[0].one_time }, 201)
}

async function createLockedShareToken({ session, id, expiresIn, oneTime, snapshot }) {
  requireBrowserForSealed(session)
  const { rows } = await query(
    `insert into share_tokens (draft_id, created_by, one_time, expires_at, snapshot)
     select $1::uuid, $2::uuid, $3::boolean, now() + ($4::integer * interval '1 second'), $5::jsonb
      where exists (select 1 from drafts where id = $1::uuid and user_id = $2::uuid and locked)
     returning token, expires_at, one_time`,
    [id, session.uid, oneTime, expiresIn, JSON.stringify(snapshot)]
  )
  if (!rows[0]) {
    const { rows: found } = await query('select locked from drafts where id = $1 and user_id = $2', [id, session.uid])
    if (found[0]) throw new HttpError(400, 'snapshot is only for a locked draft')
    throw notFound()
  }
  return json({ token: rows[0].token, expires_at: rows[0].expires_at, one_time: rows[0].one_time }, 201)
}

/** DELETE /api/drafts/:id/share-tokens/:token: owner only. The link stops working at once. */
async function revokeShareToken({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id) || !isUuid(params.token)) throw shareLinkNotFound()
  const { rows } = await query(
    `delete from share_tokens s
      using drafts d
      where s.token = $1 and s.draft_id = $2 and d.id = s.draft_id and d.user_id = $3
     returning s.token`,
    [params.token, params.id, session.uid]
  )
  if (!rows[0]) throw shareLinkNotFound()
  return new Response(null, { status: 204 })
}

/** DELETE /api/drafts/:id/share-tokens: owner only. Every share link of the draft stops working. */
async function revokeAllShareTokens({ request, params }) {
  const session = await requireUser(request)
  if (!isUuid(params.id)) throw notFound()
  const { rows } = await query('select 1 from drafts where id = $1 and user_id = $2', [params.id, session.uid])
  if (!rows[0]) throw notFound()
  await query('delete from share_tokens where draft_id = $1', [params.id])
  return new Response(null, { status: 204 })
}

export const draftRoutes = [
  { method: 'GET', path: '/drafts', handler: listDrafts, ci: true },
  { method: 'POST', path: '/drafts', handler: createDraft, ci: true },
  { method: 'GET', path: '/drafts/:id', handler: getDraft, ci: true },
  { method: 'GET', path: '/drafts/:id/outline', handler: getDraftOutline, ci: true },
  { method: 'PATCH', path: '/drafts/:id', handler: updateDraft, ci: true },
  { method: 'POST', path: '/drafts/:id/publish', handler: publishDraft, ci: true },
  { method: 'POST', path: '/drafts/:id/duplicate', handler: duplicateDraft, ci: true },
  { method: 'GET', path: '/drafts/:id/export', handler: exportDraft, ci: true },
  { method: 'DELETE', path: '/drafts/:id', handler: deleteDraft, ci: true },
  { method: 'POST', path: '/drafts/:id/share-tokens', handler: createShareToken, ci: true },
  { method: 'DELETE', path: '/drafts/:id/share-tokens', handler: revokeAllShareTokens, ci: true },
  { method: 'DELETE', path: '/drafts/:id/share-tokens/:token', handler: revokeShareToken, ci: true },
  { method: 'PATCH', path: '/drafts/:id/posts/:postId', handler: patchPostText, ci: true }
]
