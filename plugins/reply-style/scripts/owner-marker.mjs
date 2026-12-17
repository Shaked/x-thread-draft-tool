#!/usr/bin/env node
// Opt-in for the question hooks. The dispatcher's tick script writes a marker file in its own container;
// a session with no marker file (every task session) is not checked. The path is REPLY_STYLE_OWNER_MARKER when set,
// else ~/.claude/reply-style-owner. Node 20, no dependencies. Reads only: the file's existence.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Where the marker file is. */
export function markerPath(env = process.env) {
  return env.REPLY_STYLE_OWNER_MARKER || join(homedir(), '.claude', 'reply-style-owner')
}

/** True only when the marker file exists. Any error reads as "not opted in" (fail-open). */
export function optedIn(env = process.env) {
  try {
    return existsSync(markerPath(env))
  } catch {
    return false
  }
}
