// The metrics answers as an assistant gets them (#1045): the numbers of GET /admin/metrics and /admin/metrics/series, without what
// says nothing. The REST answers stay whole; the admin page reads those.
import { json } from '../http.js'

const round = (value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value)

/** One group: its own dimensions, the counts above 0 and the times that had enough samples. */
function shortRow({ group, count, errors, cold, tokens, p50, p90, p95, p99, p99_9, mean, max }) {
  const dims = Object.entries(group).filter(([, value]) => value !== 'all' && value !== '-')
  const times = Object.entries({ p50, p90, p95, p99, p99_9, mean, max }).filter(([, value]) => value !== null)
  const failed = Object.entries(errors).filter(([, value]) => value > 0)
  return {
    ...Object.fromEntries(dims),
    count,
    ...(failed.length > 0 && { errors: Object.fromEntries(failed) }),
    ...(cold > 0 && { cold }),
    ...(tokens.calls > 0 && { tokens }),
    ms: Object.fromEntries(times.map(([name, value]) => [name, round(value)]))
  }
}

const shortMetrics = ({ window, metrics }) => ({ window, metrics: metrics.map(shortRow) })

/** One metric: [time, value] pairs, with the unit once. */
const shortSeries = ({ name, route, window, grain, points }) => ({
  name,
  route,
  window,
  grain,
  unit: points[0]?.unit,
  points: points.map(({ at, value }) => [grain === 'day' ? at.slice(0, 10) : `${at.slice(0, 13)}Z`, round(value)])
})

/** The same response with a shorter body; an error passes as it is. */
const shorten = (shape) => async (response) => (response.ok ? json(shape(await response.json())) : response)

export const shortenMetrics = shorten(shortMetrics)
export const shortenSeries = shorten(shortSeries)
