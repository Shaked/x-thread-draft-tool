# The editor behaves the same, with one screen state inside

- The draft editor looks and acts as before.
- Inside, its screen is now one value: loading, locked, editing, conflict, published, signed out, or a draft that did not open.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/953

## Technical details

Screens: /

- `src/utils/editorScreen.js`: `screenStateOf` picks the screen from the loading, error, sealed draft, conflict, published and signed-out flags, first match wins.
- `src/pages/DraftEditor.jsx`: the top-level render switches on that value instead of three separate checks. The banners keep their own conditions.
