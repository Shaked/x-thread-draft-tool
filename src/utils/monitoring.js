// Starts the error and visit reports (docs/plans/front-end-monitoring.md) once the page has loaded. Only on the deployed
// app: a local run or a CI test sends nothing, unless VITE_MONITORING_ENV names an environment for it at build time.
const ENVIRONMENTS = {
  'x-thread-draft-tool.vercel.app': 'production',
  'x-thread-draft-tool-preview.vercel.app': 'preview'
}

const FAILED_STARTS = 'xt-start-failed' // written by index.html
const OPEN_AFTER_MS = 10_000

// The failed tries before this one, once this one has stayed open: a screen is drawn and no reload is waiting (index.html).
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

export function startMonitoring({
  environment = import.meta.env.VITE_MONITORING_ENV || ENVIRONMENTS[window.location.hostname],
  load = () => import('./monitoringClients')
} = {}) {
  if (!environment) return
  const early = [] // errors from before Sentry is ready
  const keep = ({ error, reason }) => {
    if (error ?? reason) early.push(error ?? reason)
  }
  window.addEventListener('error', keep)
  window.addEventListener('unhandledrejection', keep)
  const begin = async () => {
    try {
      const { start, reportFailedStarts } = await load()
      start(environment, early)
      setTimeout(() => {
        const failed = takeFailedStarts()
        if (failed.length > 0) reportFailedStarts(failed)
      }, OPEN_AFTER_MS)
    } catch {
      // The reports are extra: the app works the same without them.
    } finally {
      window.removeEventListener('error', keep)
      window.removeEventListener('unhandledrejection', keep)
    }
  }
  if (document.readyState === 'complete') begin()
  else window.addEventListener('load', begin, { once: true })
}
