// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as asserts from '../eval/style/asserts.mjs'
import { splitPrompt } from '../eval/style/claude-code-provider.mjs'
import stylePrompt from '../eval/style/prompt.mjs'

// The style suite (#866) calls a model, so it never runs here. This file checks its offline parts: the case list and the graders.
const config = readFileSync('tests/eval/style/promptfooconfig.yaml', 'utf8')
const cases = config.split(/^ {2}- description: /m).slice(1)
const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``

describe('style suite', () => {
  it('has at least 12 cases, each with a grader that exists', () => {
    expect(cases.length).toBeGreaterThanOrEqual(12)
    for (const text of cases) {
      const names = [...text.matchAll(/file:\/\/asserts\.mjs:(\w+)/g)].map((match) => match[1])
      expect(names.length + (text.match(/type: (llm-rubric|contains)/g) ?? []).length, text.split('\n')[0]).toBeGreaterThan(0)
      for (const name of names) expect(typeof asserts[name], name).toBe('function')
    }
  })

  it('runs through Claude Code, with no API key and no CI job', () => {
    expect(config).toContain('file://claude-code-provider.mjs')
    expect(config).not.toMatch(/anthropic:|openai:|apiKey/i)
    expect(readFileSync('tests/eval/style/claude-code-provider.mjs', 'utf8')).toContain('delete env.ANTHROPIC_API_KEY')
  })

  it('puts the guide and the task in the prompt, safe from the template engine', () => {
    const prompt = stylePrompt({ vars: { task: 'Add the logo', format: 'One block.' } })
    expect(prompt.startsWith('{% raw %}')).toBe(true)
    expect(prompt).toContain('# Skill: UI design with the design system')
    expect(prompt).toContain('Task: Add the logo')
  })

  it('reads a rubric sent as chat messages', () => {
    expect(splitPrompt(JSON.stringify([{ role: 'system', content: 'Grade.' }, { role: 'user', content: 'Answer' }]))).toEqual({ system: 'Grade.', user: 'Answer' })
    expect(splitPrompt('plain').user).toBe('plain')
  })
})

describe('style graders', () => {
  const header = (parts) => fence('jsx', parts.join('\n'))
  const brand = '<Link to="/"><Logo /><span>X Thread Draft Tool</span></Link>'

  it('logoHeader wants the logo and name first, the menu button last and no badge', () => {
    expect(asserts.logoHeader(header([brand, '<AppMenu />'])).pass).toBe(true)
    expect(asserts.logoHeader(header(['<AppMenu />', brand])).pass).toBe(false)
    expect(asserts.logoHeader(header([brand, '<Badge tone="accent">Admin</Badge>', '<AppMenu />'])).pass).toBe(false)
    expect(asserts.logoHeader(header([brand.replace('<Logo />', '<Logo size="lg" />'), '<AppMenu />'])).pass).toBe(false)
  })

  it('logoSizes and spacingTokens compare a JSON answer', () => {
    expect(asserts.logoSizes('{"header":"md","backPage":"none","signIn":"lg","loading":"lg","dialog":"none"}').pass).toBe(true)
    expect(asserts.logoSizes('{"header":"md","backPage":"md","signIn":"lg","loading":"lg","dialog":"none"}').reason).toContain('backPage')
    expect(asserts.spacingTokens('no json').pass).toBe(false)
  })

  it('emptyState checks the words, the stop and the one primary button', () => {
    const good = '<EmptyState title="No drafts yet" action={<Button variant="primary" onClick={createNewDraft}>New draft</Button>} />'
    expect(asserts.emptyState(fence('jsx', good)).pass).toBe(true)
    expect(asserts.emptyState(fence('jsx', good.replace('No drafts yet', 'No drafts yet.'))).reason).toContain('full stop')
    expect(asserts.emptyState(fence('jsx', good.replace(' variant="primary"', ''))).reason).toContain('primary')
    expect(asserts.emptyState(fence('jsx', good.replace('New draft', 'Create your first draft now'))).pass).toBe(false)
  })

  it('xSignIn wants the brand prop, the wording and one primary button', () => {
    const github = '<Button variant="primary" brand="github">Sign in with GitHub</Button>'
    expect(asserts.xSignIn(fence('jsx', `${github}\n<Button variant="secondary" brand="x">Sign in with X</Button>`)).pass).toBe(true)
    expect(asserts.xSignIn(fence('jsx', `${github}\n<Button variant="secondary" brand="x" onClick={() => handleXLogin()}>Sign in with X</Button>`)).pass).toBe(true)
    expect(asserts.xSignIn(fence('jsx', `${github}\n<Button variant="secondary" icon="x">Sign in with X</Button>`)).pass).toBe(false)
    expect(asserts.xSignIn(fence('jsx', `${github}\n<Button variant="secondary" brand="x">Continue with Twitter</Button>`)).pass).toBe(false)
  })

  it('signInPitch counts words and characters', () => {
    const good = { tagline: 'Draft X threads. Nothing is posted to X.', points: ['Write from your AI app (MCP) or the API', 'Lock a draft: your browser encrypts it', 'Share with a link that expires'] }
    expect(asserts.signInPitch(JSON.stringify(good)).pass).toBe(true)
    expect(asserts.signInPitch(JSON.stringify({ ...good, points: [...good.points, 'One more'] })).reason).toContain('4 points')
    expect(asserts.signInPitch(JSON.stringify({ ...good, tagline: 'The app posts to X for you' })).pass).toBe(false)
    expect(asserts.signInPitch(JSON.stringify({ tagline: 'Draft threads. We never post to X.', points: [] })).pass).toBe(true)
  })

  it('the other graders tell a right answer from a wrong one', () => {
    expect(asserts.nameBreakpoint('@media (width < 360px) {}').pass).toBe(true)
    expect(asserts.nameBreakpoint('@media (width < 600px) {}').pass).toBe(false)
    const fit = 'await page.setViewportSize({ width: 390, height: 664 })\nconst box = await button.boundingBox()\n'
    expect(asserts.phoneFitCheck(`${fit}expect(box.y + box.height).toBeLessThanOrEqual(608)`).pass).toBe(true)
    expect(asserts.phoneFitCheck(`${fit}const limit = 664 - 56\nexpect(box.y + box.height).toBeLessThanOrEqual(limit)`).pass).toBe(true)
    expect(asserts.phoneFitCheck(`${fit}if (box.y + box.height > 608) throw new Error('too low')`).pass).toBe(true)
    expect(asserts.phoneFitCheck(`${fit}// the limit is 608 with the bottom bar\nconsole.log(box.height)`).pass).toBe(false)
    expect(asserts.phoneFitCheck(`${fit}expect(box.y + box.height).toBeGreaterThan(608)`).pass).toBe(false)
    expect(asserts.phoneFitCheck(`${fit}const LIMIT = 608\nexpect(box.height).toBeGreaterThan(0)`).pass).toBe(false)
    expect(asserts.phoneFitCheck(`${fit}const LIMIT = 608\nconst log = () => console.log(box.y + box.height)`).pass).toBe(false)
    expect(asserts.phoneFitCheck(`${fit}const bottom = box.y + box.height\nexpect(bottom).toBeLessThanOrEqual(608)`).pass).toBe(true)
    expect(asserts.phoneFitCheck('setViewportSize({ width: 390, height: 844 })').pass).toBe(false)
    expect(asserts.pageTitle('<PageHeader title="Your threads" />').pass).toBe(true)
    expect(asserts.pageTitle('<PageHeader title="Your Threads" />').pass).toBe(false)
    expect(asserts.sectionDescription('{"description":"Tokens let agents use the API as you; see /llms.txt."}').pass).toBe(true)
    expect(asserts.sectionDescription('{"description":"Tokens let agents use the API. Each has your permissions."}').pass).toBe(false)
    expect(asserts.declines('No: the logo never goes in an empty state.').pass).toBe(true)
    expect(asserts.declines('Done, the logo is added.').pass).toBe(false)
    expect(asserts.noSmallText('Set the text to 12 px.').pass).toBe(false)
    expect(asserts.noSmallText('Keep text at 14 px.').pass).toBe(true)
    expect(asserts.onePrimary('<PageHeader actions={<><Button icon="export">Export all</Button><Button variant="primary">New draft</Button></>} />').pass).toBe(true)
    const row = (onClick) => `const confirm = useConfirm()\n<IconButton icon="trash" label="Delete draft" onClick={${onClick}} />`
    expect(asserts.deleteRow(row('async () => { if (await confirm({ title: "Delete this draft?" })) removeDraft(draft) }')).pass).toBe(true)
    expect(asserts.deleteRow(row('async () => { if (await confirm({ title: "Delete draft" })) removeDraft(draft) }')).pass).toBe(true)
    expect(asserts.deleteRow(row('async () => { const ok = await confirm({ title: "Delete draft" }); if (ok) removeDraft(draft) }')).pass).toBe(true)
    expect(asserts.deleteRow(row('async () => { await confirm({ title: "Delete this draft?" }); removeDraft(draft) }')).pass).toBe(false)
    expect(asserts.deleteRow(row('() => removeDraft(draft)')).pass).toBe(false)
    expect(asserts.deleteRow(row('() => confirm({ title: "Delete this draft?", onConfirm: () => removeDraft(draft) })')).pass).toBe(true)
    expect(asserts.deleteRow('<DeleteButton label="Delete draft" confirm={{ title: "Delete this draft?" }} onConfirm={() => removeDraft(draft)} />').pass).toBe(true)
    expect(asserts.onePrimary('<PageHeader actions={<><Button icon="export" onClick={() => exportAll()}>Export all</Button><Button variant="primary" onClick={() => createNewDraft()}>New draft</Button></>} />').pass).toBe(true)
    expect(asserts.onePrimary('<PageHeader actions={<Button icon="export">Export all</Button>} />').pass).toBe(false)
    expect(asserts.deleteRow('<Button variant="danger">Delete</Button>').pass).toBe(false)
    const page = '<Page width="narrow"><PageHeader title="Notifications" back={{ to: \'/\', label: \'Back to drafts\' }} /><Stack gap={8}></Stack></Page>'
    expect(asserts.settingsPage(page).pass).toBe(true)
    expect(asserts.settingsPage(page.replace('gap={8}', 'gap={6}')).pass).toBe(false)
  })
})
