// Sentry (errors, and the speed of one page load in ten) and PostHog (page visits). A separate file, loaded after the app
// has started (monitoring.js), so neither slows the first screen. Everything sent goes through monitoringScrub.js.
import { breadcrumbsIntegration, browserTracingIntegration, captureException, captureMessage, init } from '@sentry/react'
import posthog from 'posthog-js/dist/module.slim.no-external'
import { AnalyticsExtensions } from 'posthog-js/dist/extension-bundles'
import { FAILED_START, scrubSentryEvent, scrubSpan, scrubVisit } from './monitoringScrub'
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
    // The default adds the host to a failed request's own message, which many screens show.
    enhanceFetchErrorMessages: false,
    // The default reports how many timings were left out, on nearly every page load.
    sendClientReports: false,
    integrations: (defaults) => [
      // BrowserSession sends a report on every page load, also when nothing failed.
      ...defaults.filter(({ name }) => !['Breadcrumbs', 'BrowserSession', 'Console'].includes(name)),
      // The last page changes and API calls before an error; never clicks (they name what was clicked) or console text.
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
    // Counts visitors without a cookie or anything stored in the browser.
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

// The app opens by itself after a failed start (index.html), so this goes out from the try that worked. From the third failure on
// the person has waited for some seconds: that is an error.
function reportFailedStarts(causes) {
  const many = causes.length > 2
  captureMessage(many ? FAILED_START.many : FAILED_START.few, {
    level: many ? 'error' : 'warning',
    tags: { 'start.failures': causes.length, 'start.causes': causes.join(' ') }
  })
}

export function start(environment, earlyErrors, failedStarts) {
  if (VITE_SENTRY_DSN) startSentry(environment)
  for (const error of earlyErrors) captureException(error)
  if (failedStarts.length > 0) reportFailedStarts(failedStarts)
  if (VITE_POSTHOG_PROJECT_TOKEN && environment !== 'preview') startPostHog()
}
