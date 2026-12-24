import { HttpError, json, readJson } from '../http.js'
import { JUDGE_WORKFLOW_PATH, opsDailyAudience, opsEventsAudience, opsJudgeAudience, OPS_WORKFLOW_PATH, verifyOpsToken } from '../oidc-ci.js'
import { ingestBatch } from '../ops/ingest.js'
import { runDailyStep } from '../metrics/daily.js'
import { report } from '../judge/examples.js'

// Central metrics plan M2 (#439, task #448) and O5 (#336), and the judge's scores (#1053). Each route checks its own OIDC audience
// (verifyOpsToken), not a `ci: true` route.
const MAX_BODY_BYTES = 2_000_000
const JWT_RE = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/

// The audience and the workflow each ops path accepts: a token works on one route only.
const OPS_CALLERS = new Map([
  ['/ops/events', [opsEventsAudience, OPS_WORKFLOW_PATH]],
  ['/ops/metrics-daily', [opsDailyAudience, OPS_WORKFLOW_PATH]],
  ['/ops/judge-examples', [opsJudgeAudience, JUDGE_WORKFLOW_PATH]]
])

function bearerToken(request) {
  const match = (request.headers.get('authorization') ?? '').match(JWT_RE)
  return match && match[1].length <= 4096 ? match[1] : null
}

/**
 * The /ops gate (the router calls it before the 405 and the 401 answers). True only for the token of
 * the path's own workflow on its own POST path; every other caller gets 404 from the router. Fails closed.
 */
export async function opsPathOpen(request, path) {
  try {
    const caller = request.method === 'POST' ? OPS_CALLERS.get(path) : undefined
    const token = bearerToken(request)
    if (!caller || !token) return false
    return (await verifyOpsToken(token, process.env, ...caller)) !== null
  } catch {
    return false
  }
}

/** POST /api/ops/events: one batch of ops events from metrics-daily.yml. Only that workflow's token passes. */
async function postOpsEvents({ request }) {
  const token = bearerToken(request)
  if (!token || !(await verifyOpsToken(token, process.env, opsEventsAudience))) {
    throw new HttpError(401, 'Invalid or expired API token')
  }
  const body = await readJson(request, MAX_BODY_BYTES)
  return json(await ingestBatch(body))
}

/** POST /api/ops/metrics-daily: the daily step (O5). Same workflow, its own audience. Answers counts only. */
async function postOpsDaily({ request }) {
  const token = bearerToken(request)
  if (!token || !(await verifyOpsToken(token, process.env, opsDailyAudience))) {
    throw new HttpError(401, 'Invalid or expired API token')
  }
  return json(await runDailyStep({ now: Date.now() }))
}

/** POST /api/ops/judge-examples: the judge's scores on our own examples, as Markdown. Only judge-examples.yml's token passes. */
async function postJudgeExamples({ request }) {
  const token = bearerToken(request)
  if (!token || !(await verifyOpsToken(token, process.env, ...OPS_CALLERS.get('/ops/judge-examples')))) {
    throw new HttpError(401, 'Invalid or expired API token')
  }
  return json({ report: await report() })
}

export const opsRoutes = [
  { method: 'POST', path: '/ops/events', handler: postOpsEvents, selfAuth: true },
  { method: 'POST', path: '/ops/metrics-daily', handler: postOpsDaily, selfAuth: true },
  { method: 'POST', path: '/ops/judge-examples', handler: postJudgeExamples, selfAuth: true }
]
