// Registers the service worker (vite-plugin-pwa's registerSW is passed in). An open tab never reloads by
// itself: in prompt mode registerSW's controlling handler calls window.location.reload() unless onNeedReload
// is given, so a no-op is given and typing that is not saved yet is never lost.
export function registerServiceWorker(registerSW) {
  return registerSW({
    immediate: true,
    onNeedReload() {},
  })
}
