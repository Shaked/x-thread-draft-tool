import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportGoFailure, startMonitoring } from '../../src/utils/monitoring'
import { safeMessage, scrubSentryEvent, scrubSpan, scrubUrl, scrubVisit } from '../../src/utils/monitoringScrub'

const ORIGIN = 'https://app.test'
const DRAFT = 'my secret draft'

describe('scrubUrl', () => {
  it.each([
    ['/draft/1f0c-22?q=secret#k=key', '/draft/:id'],
    [`${ORIGIN}/x-thread-preview/token#k=key`, `${ORIGIN}/x-thread-preview/:id`],
    ['/api/drafts/1f0c/revisions/7/restore', '/api/drafts/:id/revisions/:id/restore'],
    [`${ORIGIN}/assets/index-BNAs_x.js`, `${ORIGIN}/assets/index-BNAs_x.js`],
    ['/api/share/token.js', '/api/share/:id'],
    ['/settings/rules/default:voice', '/settings/rules/:id'],
    ['https://store.blob.test/images/secret.png', 'https://store.blob.test'],
    ['data:text/plain,secret', 'data::address'],
    ['/', '/']
  ])('%s becomes %s', (address, expected) => expect(scrubUrl(address, ORIGIN)).toBe(expected))
})

describe('safeMessage', () => {
  it.each([
    'Load failed',
    "Cannot read properties of undefined (reading 'posts')",
    "undefined is not an object (evaluating 'draft.posts')",
    'Importing a module script failed.',
    'The app opened after a failed start'
  ])('keeps what the browser writes: %s', (message) => expect(safeMessage(message, ORIGIN)).toBe(message))

  it('keeps only the number of a React error and the file of a failed load', () => {
    expect(safeMessage(`Minified React error #31; visit https://react.dev/errors/31?args[]=${DRAFT}`, ORIGIN)).toBe('Minified React error #31')
    expect(safeMessage(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/a-1.js`, ORIGIN)).toBe(
      `Failed to fetch dynamically imported module: ${ORIGIN}/assets/a-1.js`
    )
  })

  it.each([`Unexpected token 'm', "${DRAFT}" is not valid JSON`, `Load failed ${DRAFT}`, DRAFT, undefined])('does not send: %s', (message) =>
    expect(safeMessage(message, ORIGIN)).toBe('(message not sent)')
  )
})

describe('no report carries draft text', () => {
  it('an error event', () => {
    const frame = { filename: `${window.location.origin}/assets/index-1.js`, function: 'save', lineno: 1, colno: 2, vars: { DRAFT }, context_line: DRAFT }
    const sent = scrubSentryEvent({
      event_id: '1', level: 'error', message: DRAFT, extra: { DRAFT }, user: { username: DRAFT }, transaction: `/draft/${DRAFT}`,
      request: { url: `${window.location.origin}/draft/${DRAFT}`, query_string: DRAFT, headers: { Referer: DRAFT } },
      contexts: { trace: { trace_id: 't', span_id: 's', data: { DRAFT } }, state: { DRAFT } },
      exception: { values: [{ type: 'SyntaxError', value: DRAFT, mechanism: { type: 'x', handled: false, data: { DRAFT } }, stacktrace: { frames: [frame] } }] },
      breadcrumbs: [{ category: 'fetch', message: DRAFT, data: { method: 'PUT', url: `/api/drafts/${DRAFT}`, body: DRAFT, status_code: 500 } }]
    })
    expect(JSON.stringify(sent)).not.toContain('secret')
    expect(sent.exception.values[0].type).toBe('SyntaxError')
    expect(sent.exception.values[0].stacktrace.frames[0]).toMatchObject({ filename: frame.filename, function: 'save', lineno: 1, colno: 2 })
    expect(sent.breadcrumbs[0].data).toEqual({ method: 'PUT', status_code: 500, url: '/api/drafts/:id' })
  })

  it('a stack with message lines that look like code lines', () => {
    const file = `${window.location.origin}/assets/index-1.js`
    const frames = [
      { filename: 'https://x.com', function: 'my secret line ' },
      { filename: 'secret', function: 'secretWho' },
      { filename: file, function: 'secretWord', lineno: 1, colno: 2 },
      { filename: file, function: 'a secret sentence', lineno: 1, colno: 2 },
      { filename: file, function: 'Object.save [as onSave]', lineno: 3, colno: 4 }
    ]
    const sent = scrubSentryEvent({ exception: { values: [{ type: 'Error', value: 'it broke\nat secretWord', stacktrace: { frames } }] } })
    expect(sent.exception.values[0].stacktrace.frames.map((frame) => frame.function)).toEqual(['?', '?', 'Object.save [as onSave]'])
    expect(JSON.stringify(sent)).not.toContain('secret')
  })

  it('a timing', () => {
    const sent = scrubSpan({
      name: `GET /api/drafts/${DRAFT}`, is_segment: false,
      attributes: { 'sentry.op': 'http.client', 'http.request.method': 'GET', 'url.path': '/api/drafts/secret', 'url.query': 'secret', 'lcp.element': DRAFT, 'device.processor_count': 8, 'network.connection.rtt': 50, size: 3 }
    })
    expect(JSON.stringify(sent)).not.toContain('secret')
    expect(sent.name).toBe('GET /api/drafts/:id')
    expect(sent.attributes).toEqual({ 'sentry.op': 'http.client', 'http.request.method': 'GET', 'url.path': '/api/drafts/:id', size: 3 })
  })

  it('a page visit, and autocapture is dropped', () => {
    const properties = { $browser: 'Safari', $current_url: '/draft/secret#k=secret', $pathname: '/draft/secret', title: DRAFT, $referrer: '/draft/secret' }
    const sent = scrubVisit({ event: '$pageview', uuid: 'u', properties, $set: { DRAFT }, $set_once: { $initial_current_url: DRAFT } })
    expect(JSON.stringify(sent)).not.toContain('secret')
    expect(sent.properties).toEqual({ $browser: 'Safari', $current_url: '/draft/:id', $pathname: '/draft/:id' })
    expect(scrubVisit({ event: '$autocapture', properties })).toBeNull()
  })
})

describe('startMonitoring', () => {
  afterEach(() => vi.restoreAllMocks())

  it('loads nothing on a host that is not the deployed app', () => {
    const load = vi.fn()
    startMonitoring({ load })
    expect(load).not.toHaveBeenCalled()
  })

  it('waits for the page load, then hands over the errors that came before', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive')
    const start = vi.fn()
    const load = vi.fn(async () => ({ start }))
    startMonitoring({ environment: 'test', load })
    const error = new Error('early')
    window.dispatchEvent(new ErrorEvent('error', { error }))
    expect(load).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith('test', [error]))
  })

  describe('failed starts that index.html kept', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      sessionStorage.setItem('xt-start-failed', 'script-saved empty')
      document.body.innerHTML = '<div id="root"><p>App</p></div>'
    })
    afterEach(() => {
      vi.useRealTimers()
      sessionStorage.clear()
      document.body.innerHTML = ''
    })
    const open = async () => {
      const reportFailedStarts = vi.fn()
      startMonitoring({ environment: 'test', load: async () => ({ start: vi.fn(), reportFailedStarts }) })
      await vi.advanceTimersByTimeAsync(9000)
      expect(reportFailedStarts).not.toHaveBeenCalled()
      return reportFailedStarts
    }

    it('are reported once the app has stayed open', async () => {
      const report = await open()
      await vi.advanceTimersByTimeAsync(1000)
      expect(report).toHaveBeenCalledExactlyOnceWith(['script-saved', 'empty'])
      expect(sessionStorage.getItem('xt-start-failed')).toBeNull()
    })

    it.each([
      ['the app stopped again', '<div id="root"></div>'],
      ['a reload is waiting', '<p id="start-status">Opening the app…</p><div id="root"><p>App</p></div>']
    ])('stay for the next try when %s', async (_, html) => {
      const report = await open()
      document.body.innerHTML = html
      await vi.advanceTimersByTimeAsync(1000)
      expect(report).not.toHaveBeenCalled()
      expect(sessionStorage.getItem('xt-start-failed')).toBe('script-saved empty')
    })
  })

  it('a failed load of the reports does not reach the app', async () => {
    const load = vi.fn(() => Promise.reject(new Error('blocked')))
    startMonitoring({ environment: 'test', load })
    await vi.waitFor(() => expect(load).toHaveBeenCalled())
  })
})

const { sentry, posthog } = vi.hoisted(() => ({
  sentry: { init: vi.fn(), captureMessage: vi.fn() },
  posthog: { init: vi.fn(), capture: vi.fn() }
}))

vi.mock('@sentry/react', () => sentry)
vi.mock('posthog-js/dist/module.slim.no-external', () => ({ default: posthog }))
vi.mock('posthog-js/dist/extension-bundles', () => ({ AnalyticsExtensions: {} }))

describe('Go failure reports', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SENTRY_DSN', 'test')
    vi.stubEnv('VITE_POSTHOG_PROJECT_TOKEN', 'test')
    vi.resetModules()
    vi.clearAllMocks()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('waits for page load and sends only the fixed code and warning', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive')
    startMonitoring({ environment: 'production' })
    const pending = reportGoFailure('client_snapshot')
    expect(sentry.init).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('load'))
    await pending
    expect(sentry.captureMessage).toHaveBeenCalledExactlyOnceWith('Go failed', { level: 'warning', fingerprint: ['client_snapshot'], tags: { 'go.code': 'client_snapshot' } })
    expect(posthog.capture).toHaveBeenCalledExactlyOnceWith('go_failed', { code: 'client_snapshot' })
  })

  it('drops unexpected fields and addresses before either SDK sends a report', () => {
    const code = 'client_snapshot'
    const sent = scrubSentryEvent({
      message: 'Go failed', fingerprint: [DRAFT], tags: { 'go.code': code, label: DRAFT }, request: { url: '/draft/secret' }, extra: { DRAFT }
    })
    expect(sent).toEqual({ message: 'Go failed', level: 'warning', fingerprint: [code], tags: { 'go.code': code } })
    const properties = { code, token: 'test', $cookieless_mode: true, $current_url: '/draft/secret', $pathname: '/draft/secret', label: DRAFT }
    expect(scrubVisit({ event: 'go_failed', properties, $set: { DRAFT } })).toEqual({
      event: 'go_failed', properties: { code, token: 'test', $cookieless_mode: true }
    })
  })

  it('leaves server outcomes to the server in PostHog', async () => {
    startMonitoring({ environment: 'production' })
    for (const code of ['stale_marks', 'rejected', 'no_response']) {
      await reportGoFailure(code)
      expect(sentry.captureMessage).toHaveBeenCalledWith('Go failed', { level: 'warning', fingerprint: [code], tags: { 'go.code': code } })
      expect(scrubVisit({ event: 'go_failed', properties: { code } })).toBeNull()
    }
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  it('rejects free text, inherited names, coerced values and success codes', async () => {
    startMonitoring({ environment: 'production' })
    for (const code of [DRAFT, 'client_secret', 'constructor', '__proto__', ['client_snapshot'], 'sent', 'reused', 'setup_saved']) {
      await reportGoFailure(code)
      expect(scrubSentryEvent({ message: 'Go failed', tags: { 'go.code': code } })).toBeNull()
      expect(scrubVisit({ event: 'go_failed', properties: { code } })).toBeNull()
    }
    expect(sentry.captureMessage).not.toHaveBeenCalled()
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  it('skips PostHog in preview and both SDKs off deployed hosts', async () => {
    startMonitoring({ environment: 'preview' })
    await reportGoFailure('client_snapshot')
    startMonitoring({ environment: '' })
    await reportGoFailure('client_snapshot')
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1)
    expect(posthog.init).not.toHaveBeenCalled()
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  it('reports nothing without configured SDKs', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', '')
    vi.stubEnv('VITE_POSTHOG_PROJECT_TOKEN', '')
    startMonitoring({ environment: 'production' })
    await reportGoFailure('client_snapshot')
    expect(sentry.captureMessage).not.toHaveBeenCalled()
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  it('contains failures in either SDK', async () => {
    startMonitoring({ environment: 'production' })
    sentry.captureMessage.mockImplementationOnce(() => { throw new Error('blocked') })
    posthog.capture.mockImplementationOnce(() => { throw new Error('blocked') })
    await expect(reportGoFailure('client_snapshot')).resolves.toBeUndefined()
    expect(posthog.capture).toHaveBeenCalledOnce()
  })
})
