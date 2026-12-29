import { breadcrumbsIntegration, browserTracingIntegration, captureException, captureMessage, init } from '@sentry/react'
import posthog from 'posthog-js/dist/module.slim.no-external'
import { AnalyticsExtensions } from 'posthog-js/dist/extension-bundles'
import { FAILED_START, GO_FAILURE, GO_EVENT, isGoFailure, scrubSentryEvent, scrubSpan, scrubVisit } from './monitoringScrub'
import { localBuildInfo } from './version'

const { VITE_SENTRY_DSN, VITE_POSTHOG_PROJECT_TOKEN, VITE_POSTHOG_HOST } = import.meta.env

function startSentry(environment) {
  init({
    dsn: VITE_SENTRY_DSN,
    environment,
    release: localBuildInfo()?.commit ?? undefined,
    dataCollection: {
      userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false
    },
    enhanceFetchErrorMessages: false,
    sendClientReports: false,
    integrations: (defaults) => [
      ...defaults.filter(({ name }) => !['Breadcrumbs', 'BrowserSession', 'Console'].includes(name)),
      breadcrumbsIntegration({ console: false, dom: false, sentry: false }),
      browserTracingIntegration({ webVitals: { ignore: ['inp'] } })
    ],
    tracesSampleRate: environment === 'production' ? 0.1 : 1,
    tracePropagationTargets: [],
    beforeSend: scrubSentryEvent,
    beforeSendSpan: scrubSpan
  })
}

function startPostHog() {
  posthog.init(VITE_POSTHOG_PROJECT_TOKEN, {
    api_host: VITE_POSTHOG_HOST,
    defaults: '2026-08-30',
    cookieless_mode: 'always',
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: false,
    rageclick: false,
    disable_session_recording: true,
    disable_surveys: true,
    advanced_disable_flags: true,
    before_send: scrubVisit,
    __extensionClasses: { historyAutocapture: AnalyticsExtensions.historyAutocapture }
  })
}

export function reportFailedStarts(causes) {
  const many = causes.length > 2
  captureMessage(many ? FAILED_START.many : FAILED_START.few, {
    level: many ? 'error' : 'warning',
    tags: { 'start.failures': causes.length, 'start.causes': causes.join(' ') }
  })
}

export function start(environment, earlyErrors) {
  if (VITE_SENTRY_DSN) startSentry(environment)
  for (const error of earlyErrors) captureException(error)
  const analytics = VITE_POSTHOG_PROJECT_TOKEN && environment !== 'preview'
  if (analytics) startPostHog()
  return code => {
    if (!isGoFailure(code)) return
    try {
      if (VITE_SENTRY_DSN) captureMessage(GO_FAILURE, { level: 'warning', fingerprint: [code], tags: { 'go.code': code } })
    } finally {
      if (analytics && code.startsWith('client_')) posthog.capture(GO_EVENT, { code })
    }
  }
}
