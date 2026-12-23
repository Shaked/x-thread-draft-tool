// The metrics answers as an assistant gets them (#1045): the numbers of GET /admin/metrics and /admin/metrics/series, without what
// says nothing. The REST answers stay whole; the admin page reads those.
import { json } from '../http.js'
import { DIMENSIONS } from '../metrics/queries.js'

const round = (value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value)

/** One group: the dimensions it was grouped by, the counts above 0 and the times that had enough samples. */
function shortRow(by, { group, count, errors, cold, tokens, p50, p90, p95, p99, p99_9, mean, max }) {
  const times = Object.entries({ p50, p90, p95, p99, p99_9, mean, max }).filter(([, value]) => value !== null)
  const failed = Object.entries(errors).filter(([, value]) => value > 0)
  return {
    ...Object.fromEntries(DIMENSIONS[by].map((dim) => [dim, group[dim]])),
    count,
    ...(failed.length > 0 && { errors: Object.fromEntries(failed) }),
    ...(cold > 0 && { cold }),
    ...(tokens.calls > 0 && { tokens }),
    ms: Object.fromEntries(times.map(([name, value]) => [name, round(value)]))
  }
}

const shortMetrics = (by) => ({ window, metrics }) => ({ window, metrics: metrics.map((row) => shortRow(by, row)) })

/**
 * One metric: [time, value] points, with the unit once. A percentile point also has its request count, which tells why it is null.
 * A number read at one moment (active users, database size) also has that moment, since the daily job runs after its day ends.
 */
const shortSeries = ({ name, route, window, grain, points }) => ({
  name,
  route,
  window,
  grain,
  unit: points[0]?.unit,
  points: points.map(({ at, value, count, taken_at }) => [
    grain === 'day' ? at.slice(0, 10) : `${at.slice(0, 13)}Z`,
    round(value),
    ...(/^p\d/.test(name) ? [count] : []),
    ...(taken_at ? [taken_at] : [])
  ])
})

/** The same response with a shorter body; an error passes as it is. */
const shorten = (shape) => async (response) => (response.ok ? json(shape(await response.json())) : response)

export const shortenMetrics = (response, by = 'route') => shorten(shortMetrics(by))(response)
export const shortenSeries = shorten(shortSeries)
