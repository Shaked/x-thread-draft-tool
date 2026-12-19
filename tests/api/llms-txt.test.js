// @vitest-environment node
// Issue #857: /llms.txt says what agents can do, and names the browser-only features (lock, unlock, share links of a locked draft).
// Reads source files only. No database, no network.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const llms = fs.readFileSync(path.join(ROOT, 'public/llms.txt'), 'utf8')
const openapi = fs.readFileSync(path.join(ROOT, 'server/openapi.js'), 'utf8')

describe('llms.txt says what agents can and cannot do (#857)', () => {
  it('does not claim that everything the web UI does is available to agents', () => {
    expect(llms).not.toMatch(/Everything the web UI does/)
    expect(openapi).not.toMatch(/Same permissions as the web UI\.'/)
  })

  it('the intro says agents can write, edit, share and export drafts through the API', () => {
    expect(llms).toMatch(/Agents can write, edit, share and export drafts through a\s+> JSON API, as the signed-in GitHub user\./)
  })

  it('the Hebrew intro and the Hebrew browser-only list say the same (AGENTS.md: both languages)', () => {
    expect(llms).toMatch(/> סוכנים יכולים לכתוב, לערוך, לשתף ולייצא טיוטות דרך JSON API/)
    const start = llms.indexOf('## רק בדפדפן')
    expect(start).toBeGreaterThan(-1)
    const section = llms.slice(start, llms.indexOf('\n## ', start + 1))
    const items = section.split('\n').filter((line) => line.startsWith('- '))
    expect(items).toHaveLength(3)
    expect(items[0]).toMatch(/403/)
    expect(items[1]).toMatch(/409/)
    expect(items[2]).toMatch(/409/)
  })

  it('has a "Browser only" list with lock, unlock and share links of a locked draft, and the 403 and 409 answers', () => {
    const start = llms.indexOf('## Browser only')
    expect(start).toBeGreaterThan(-1)
    const section = llms.slice(start, llms.indexOf('\n## ', start + 1))
    const items = section.split('\n').filter((line) => line.startsWith('- '))
    expect(items).toHaveLength(3)
    expect(items[0]).toMatch(/Lock and unlock/)
    expect(items[0]).toMatch(/[Aa] token gets 403/)
    expect(items[1]).toMatch(/share link of a locked draft/)
    expect(items[1]).toMatch(/[Aa] token gets 409/)
    expect(items[2]).toMatch(/export or duplicate/i)
    expect(items[2]).toMatch(/409/)
  })

  it('has two marks quickstart lines and the marks rule in English and Hebrew (docs/plans/draft-marks.md section 5)', () => {
    expect(llms).toMatch(/curl -s \$BASE\/api\/drafts\/DRAFT_ID\/marks -H/)
    expect(llms).toMatch(/curl -s -X POST \$BASE\/api\/drafts\/DRAFT_ID\/marks\/resolve -H/)
    const rules = llms.slice(llms.indexOf('## Rules'))
    expect(rules).toMatch(/^- Marks: `GET \/api\/drafts\/\{id\}\/marks`/m)
    expect(rules).toMatch(/^- סימונים: `GET \/api\/drafts\/\{id\}\/marks`/m)
    for (const route of ['/marks', '/marks/resolve', '/marks/{markId}']) expect(openapi).toContain(`'/drafts/{id}${route}'`)
  })
})
