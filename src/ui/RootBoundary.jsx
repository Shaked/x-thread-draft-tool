import { Component } from 'react'
import Page from './Page'
import { ReloadNotice } from './LoadBoundary'

// The top-level boundary around the whole app. React 18 removes the entire tree when a render or effect error is not
// caught, so without it any bug in the app (a value of the wrong type from the server, say) left a blank page. Here it
// shows the same Reload notice as a lazy part that fails to load (LoadBoundary), which is the only thing a person can
// do about it: reload to get the newest build. Nothing is reported from here.
export default class RootBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="app">
        <Page>
          <ReloadNotice />
        </Page>
      </div>
    )
  }
}
