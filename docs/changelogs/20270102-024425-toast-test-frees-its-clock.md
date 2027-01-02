# The message tests no longer affect each other

- The checks of a change keep working with the next version of the browser stand-in they run in.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1208

## Technical details

`tests/unit/rare-toast.test.jsx` has tests on a fake clock. In jsdom 31, jsdom times its animation frames with one shared `setTimeout`, and the test clean-up asks for a frame while the clock is still fake. That timer was dropped with the fake clock, so no later test in the file got a frame, and a dismissed toast stayed on the page. The clean-up now runs the waiting timers before it restores the real clock. The app did not change.
