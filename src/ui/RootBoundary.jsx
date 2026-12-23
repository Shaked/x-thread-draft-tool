import { Component, useEffect } from 'react'

// Loads the page again until it opens (xtRecover, index.html), which also shows the status text. Nothing for the person to do.
// The effect's cleanup calls the reload off: Back from a page that did not load leads to one that works, maybe with new typing.
export function Recovering() {
  useEffect(() => window.xtRecover?.(true), [])
  return null
}

function failedTries() {
  try {
    return Number(sessionStorage.getItem('xt-start-tries')) // counted by xtRecover
  } catch {
    return 0
  }
}

// The top-level boundary around the whole app. React 18 removes the entire tree when a render or effect error is not
// caught, so without it any bug in the app (a value of the wrong type from the server, say) left a blank page. Here the
// page loads again by itself, and the browser is told about the error as if nothing had caught it, so the error reports see it.
export default class RootBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  // Not for a page that keeps stopping: it loads again every 30 s, and the first reports say it all.
  componentDidCatch(error) {
    if (failedTries() < 3) window.reportError?.(error)
  }

  render() {
    return this.state.failed ? <Recovering /> : this.props.children
  }
}
