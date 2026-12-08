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

// Register the SW. A new worker activates at once (skipWaiting + clientsClaim, vite.config.js), but this
// page is not reloaded by itself: the new build shows on the next load or the About page's Reload button.
registerSW({
  immediate: true,
})
