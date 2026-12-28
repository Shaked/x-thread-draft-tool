import { registerSW } from 'virtual:pwa-register'
import { startMonitoring } from './utils/monitoring'
import { registerServiceWorker } from './utils/registerServiceWorker'
import './styles/tokens.css'
import './styles/marker-ink.css'
import './ui/base.css'
import './App.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import RootBoundary from './ui/RootBoundary'

startMonitoring()

// RootBoundary: an error the app does not catch loads the page again, never an empty page (index.html does it, also for a main script that does not start).
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootBoundary>
      <App />
    </RootBoundary>
  </React.StrictMode>,
)

// Register the SW. A new worker takes control at once (skipWaiting + clientsClaim, vite.config.js). A page
// opened after the deploy still shows the build the old worker cached; the next load gets the new build. An
// open tab never reloads by itself: registerSW's controlling handler would call window.location.reload() in
// prompt mode, so onNeedReload is a no-op and typing that is not saved yet is never lost. People get the new
// build from the About page banner or their next visit.
registerServiceWorker(registerSW)
