const ENVIRONMENTS = {
  'x-thread-draft-tool.vercel.app': 'production',
  'x-thread-draft-tool-preview.vercel.app': 'preview'
}

const FAILED_STARTS = 'xt-start-failed'
const OPEN_AFTER_MS = 10_000

function takeFailedStarts() {
  if (!document.getElementById('root')?.hasChildNodes() || document.getElementById('start-status')) return []
  try {
    const failed = sessionStorage.getItem(FAILED_STARTS)
    sessionStorage.removeItem(FAILED_STARTS)
    return failed?.split(' ') ?? []
  } catch {
    return []
  }
}

let goReporter

export async function reportGoFailure(code) {
  try {
    const report = await goReporter
    await report?.(code)
  } catch {
    return
  }
}

export function startMonitoring({
  environment = import.meta.env.VITE_MONITORING_ENV || ENVIRONMENTS[window.location.hostname],
  load = () => import('./monitoringClients')
} = {}) {
  goReporter = undefined
  if (!environment) return
  const early = []
  const keep = ({ error, reason }) => {
    if (error ?? reason) early.push(error ?? reason)
  }
  window.addEventListener('error', keep)
  window.addEventListener('unhandledrejection', keep)
  const begin = async () => {
    try {
      const { start, reportFailedStarts } = await load()
      const report = start(environment, early)
      setTimeout(() => {
        const failed = takeFailedStarts()
        if (failed.length > 0) reportFailedStarts(failed)
      }, OPEN_AFTER_MS)
      return report
    } catch {
      return
    } finally {
      window.removeEventListener('error', keep)
      window.removeEventListener('unhandledrejection', keep)
    }
  }
  goReporter = document.readyState === 'complete'
    ? begin()
    : new Promise(resolve => window.addEventListener('load', resolve, { once: true })).then(begin)
}
