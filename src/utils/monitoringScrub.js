// What may leave the browser in an error or visit report. Draft text, titles, draft ids, share tokens and the key after
// "#" never do: each function lists what is allowed, and anything else is replaced or dropped.

// Every fixed word in the app's own addresses. Any other part of an address (an id, a token) becomes ":id".
const WORDS = new Set((
  'about admin api apps assets audit auth authorize callback challenge changelog device draft drafts duplicate encryption ' +
  'events flags from-url grants images keys lock login logout mark-kinds markers marks me metrics new oauth poll privacy providers publish ' +
  'resolve restore revisions rows rules series settings share share-tokens share-views start stats status suggest summary terms tokens ' +
  'unlock upload users version view-as writing-rules x x-thread-preview'
).split(' '))
const APP_FILE = /^[\w.-]+\.(js|css|html|png|ico|svg|webmanifest)$/

/** The address with only its fixed words: "/draft/1f0c?x=1#k=abc" gives "/draft/:id". Another site gives its origin only. */
export function scrubUrl(address, origin = globalThis.location?.origin) {
  let url
  try {
    url = new URL(address, origin)
  } catch {
    return ':address'
  }
  if (!/^https?:$/.test(url.protocol)) return `${url.protocol}:address`
  if (url.origin !== origin) return url.origin
  const parts = url.pathname.split('/')
  const isFile = parts.length === 2 || (parts.length === 3 && parts[1] === 'assets')
  const path = parts
    .map((part, i) => (part === '' || WORDS.has(part) || (isFile && i === parts.length - 1 && APP_FILE.test(part)) ? part : ':id'))
    .join('/')
  return /^https?:/.test(address) ? origin + path : path
}

// Messages the browser and React write themselves, with at most a name from the code in them. Any other message can hold
// what a person typed (JSON.parse quotes its input, for example), so it is not sent; the error's type and stack are.
const NAME = String.raw`[\w$.[\]()]{1,80}`
const SAFE_MESSAGES = [
  /^(Load failed|Failed to fetch|Script error\.?|Importing a module script failed\.?|NetworkError when attempting to fetch resource\.?)$/,
  /^(Maximum call stack size exceeded\.?|ResizeObserver loop [a-z ]+\.?|The (user|operation) (was )?aborted( a request)?\.?)$/,
  new RegExp(`^Cannot (read|set) propert(y|ies) of (undefined|null) \\((reading|setting) '[\\w$]{1,40}'\\)$`),
  new RegExp(`^(undefined|null) is not (an object|a function) \\(evaluating '${NAME}'\\)$`),
  new RegExp(`^${NAME} is not (a function|defined|a constructor|iterable)$`),
  new RegExp(`^(Can't find variable: ${NAME}|Cannot access '[\\w$]{1,40}' before initialization\\.?)$`)
]
/** The app's own two messages: it opened after one or two failed tries, or after more. */
export const FAILED_START = { few: 'The app opened after a failed start', many: 'The app opened after three or more failed starts' }
const REACT_ERROR = /^Minified React error #\d+/
const LOAD_ERROR = /^(Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS for)(: | )(\S+)$/

export function safeMessage(message, origin) {
  const text = String(message ?? '')
  if (Object.values(FAILED_START).includes(text)) return text
  const load = LOAD_ERROR.exec(text)
  if (load) return `${load[1]}: ${scrubUrl(load[3], origin)}`
  return REACT_ERROR.exec(text)?.[0] ?? (SAFE_MESSAGES.some((safe) => safe.test(text)) ? text : '(message not sent)')
}

const words = (text) => text.split(/[^\w$]+/).filter(Boolean)
const FUNCTION_NAME = /^(new )?[\w$.<>]{1,80}( \[as [\w$]{1,40}\])?$/

/** The stack, in names and places from the code only. A stack starts with the error's message, and Sentry reads a message line
 *  that looks like a code line as one: a line without a place in a file is dropped, and so is a name the unsent message holds. */
function scrubFrames(frames, message) {
  const unsent = new Set(safeMessage(message) === message ? [] : words(String(message ?? '')))
  return frames
    ?.filter(({ filename, lineno, colno }) => /^https?:/.test(filename) && lineno && colno)
    .map(({ filename, function: name, lineno, colno, in_app, debug_id }) => ({
      filename: scrubUrl(filename),
      function: FUNCTION_NAME.test(name) && !words(name).some((word) => unsent.has(word)) ? name : '?',
      lineno, colno, in_app, debug_id
    }))
}

/** Sentry's error event, rebuilt from the allowed fields. */
export function scrubSentryEvent(event) {
  const { event_id, timestamp, platform, level, release, environment, sdk, tags, contexts, exception, breadcrumbs, request } = event
  return {
    event_id, timestamp, platform, level, release, environment, sdk, tags,
    contexts: contexts?.trace && { trace: { trace_id: contexts.trace.trace_id, span_id: contexts.trace.span_id } },
    message: event.message === undefined ? undefined : safeMessage(event.message),
    transaction: event.transaction && scrubUrl(event.transaction),
    request: { url: request?.url && scrubUrl(request.url), headers: { 'User-Agent': globalThis.navigator?.userAgent } },
    exception: exception && {
      values: exception.values?.map(({ type, value, mechanism, stacktrace }) => ({
        type,
        value: safeMessage(value),
        mechanism: mechanism && { type: mechanism.type, handled: mechanism.handled },
        stacktrace: stacktrace && { frames: scrubFrames(stacktrace.frames, value) }
      }))
    },
    breadcrumbs: breadcrumbs?.map(({ type, category, level: severity, timestamp: at, data = {} }) => ({
      type, category, level: severity, timestamp: at,
      data: {
        method: data.method,
        status_code: data.status_code,
        ...(data.url && { url: scrubUrl(data.url) }),
        ...(data.from && { from: scrubUrl(data.from) }),
        ...(data.to && { to: scrubUrl(data.to) })
      }
    }))
  }
}

// Numbers, and the few texts that say what a span is. Element names, page titles and query strings are not here.
const SPAN_TEXT = /^(sentry\.(op|origin|source|sample_rate|release|environment|sdk\.(name|version)|segment\.id)|http\.(request\.)?method|browser\.(name|version)|type)$/
const SPAN_DEVICE = /^(device|network|connection)\.|^(deviceMemory|hardwareConcurrency)$/
const SPAN_URL = /^(url(\.(full|path))?|http\.url|http\.route)$/

/** A timing (page load, API call): named after its kind and address, with its values limited to what is listed above. */
export function scrubSpan(span) {
  const all = span.attributes ?? {}
  const attributes = {}
  for (const [key, value] of Object.entries(all)) {
    if (SPAN_DEVICE.test(key)) continue
    if (typeof value === 'number' || typeof value === 'boolean' || SPAN_TEXT.test(key)) attributes[key] = value
    else if (SPAN_URL.test(key) && typeof value === 'string') attributes[key] = scrubUrl(value)
  }
  if (span.is_segment) {
    attributes['user_agent.original'] = globalThis.navigator?.userAgent
    attributes['sentry.segment.name'] = attributes['url.path']
  }
  span.name = [all['http.request.method'], attributes['url.path']].filter(Boolean).join(' ') || String(all['sentry.op'] ?? 'span')
  span.attributes = attributes
  return span
}

const VISIT_PROPERTIES = new Set((
  'token distinct_id $cookieless_mode $cookieless_extra $raw_user_agent $host $lib $lib_version $browser $browser_version ' +
  '$os $os_version $device_type $screen_height $screen_width $viewport_height $viewport_width $referring_domain ' +
  '$insert_id $time $timezone $timezone_offset $session_id $window_id $pageview_id $prev_pageview_id ' +
  '$prev_pageview_duration $process_person_profile $is_identified $sdk_debug_retry_queue_size'
).split(' '))

/** PostHog's page visit: which kind of page, which browser and which site it came from. Any other event is dropped. */
export function scrubVisit(event) {
  if (event?.event !== '$pageview' && event?.event !== '$pageleave') return null
  const all = event.properties ?? {}
  const properties = Object.fromEntries(Object.entries(all).filter(([key]) => VISIT_PROPERTIES.has(key)))
  for (const key of ['$current_url', '$pathname', '$prev_pageview_pathname']) if (all[key]) properties[key] = scrubUrl(all[key])
  return { uuid: event.uuid, event: event.event, timestamp: event.timestamp, properties }
}
