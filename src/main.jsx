import { registerSW } from 'virtual:pwa-register'
import './styles/tokens.css'
import './ui/base.css'
import './App.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Register the SW. A new worker takes control at once (skipWaiting + clientsClaim, vite.config.js). A page
// opened after the deploy still shows the build the old worker cached; the next load gets the new build. An
// already open page reloads itself once, when a later update check finds the new build (registerSW's
// controlling handler in prompt mode, no onNeedReload).
registerSW({
  immediate: true,
})
