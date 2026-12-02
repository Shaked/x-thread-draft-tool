import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
// IconButton has no page yet. This test renders it, so knip sees the file as used (plan section 3, first user).
import IconButton from '../../src/ui/IconButton.jsx'
import Menu from '../../src/ui/Menu.jsx'
import CopyButton from '../../src/ui/CopyButton.jsx'

// Component list (plan section 6, item 4): every file in src/ui/ has one section in docs/architecture/ui-components.md,
// with a status (built, or not built with a reason of at least 3 words), a props table and an example.
// Reads each file once. Pure text checks, well under 300 ms.

const UI_DIR = 'src/ui'
const DOC = 'docs/architecture/ui-components.md'

const components = readdirSync(UI_DIR)
  .filter((file) => file.endsWith('.jsx'))
  .map((file) => path.basename(file, '.jsx'))
  .sort()

const doc = readFileSync(DOC, 'utf8')
// Each "## Name" starts a section; the text after the heading is its body.
const sections = new Map(
  doc.split(/^## /m).slice(1).map((chunk) => {
    const [heading, ...body] = chunk.split('\n')
    return [heading.trim(), body.join('\n')]
  })
)

const iconPath = (name) => readFileSync('src/ui/Icon.jsx', 'utf8').match(new RegExp(`  ${name}: '([^']+)'`))[1]

describe('UI component list', () => {
  it('has one section for every file in src/ui and no section for a file that is not there', () => {
    expect([...sections.keys()].sort()).toEqual(components)
  })

  it.each(components)('%s has a status, a props table and an example', (name) => {
    const body = sections.get(name) ?? ''
    const status = body.match(/^- Status: (.+)$/m)?.[1] ?? ''
    if (status.startsWith('built')) {
      expect(status, `${name} built status`).toMatch(/^built( \(.+\))?$/)
    } else {
      const reason = status.match(/^not built: (.+)$/)?.[1] ?? ''
      expect(reason.split(/\s+/).length, `${name} needs a reason`).toBeGreaterThanOrEqual(3)
    }
    expect(body, `${name} props table`).toMatch(/^\| Prop \|/m)
    expect(body, `${name} example`).toMatch(/^- Example: `</m)
  })

  it('renders IconButton with its label, pressed state and a linked disabled reason', () => {
    const html = renderToStaticMarkup(createElement(IconButton, { icon: 'menu', label: 'Menu', pressed: true, disabled: true, disabledReason: 'Not available' }))
    expect(html).toContain('aria-label="Menu"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-disabled="true"')
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(describedBy).toBeTruthy()
    expect(html).toContain(`id="${describedBy}"`)
    expect(html).toContain('Not available')
  })

  it('IconButton loading sets aria-busy and shows the spinner instead of the icon', () => {
    const html = renderToStaticMarkup(createElement(IconButton, { icon: 'copy', label: 'Copy', loading: true }))
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('ui-icon-button__spinner')
    expect(html).not.toContain('<svg')
  })

  it('renders aria-haspopup on IconButton', () => {
    const html = renderToStaticMarkup(createElement(IconButton, { icon: 'history', label: 'History', haspopup: 'dialog' }))
    expect(html).toContain('aria-haspopup="dialog"')
  })

  it('renders an icon-only Menu trigger named by its label, with no visible text', () => {
    const html = renderToStaticMarkup(createElement(Menu, { trigger: { label: 'Copy', icon: 'copy', iconOnly: true }, items: [{ label: 'Copy text', onSelect() {} }] }))
    expect(html).toContain('aria-label="Copy"')
    expect(html).toContain('aria-haspopup="menu"')
    const holder = document.createElement('div')
    holder.innerHTML = html
    expect(holder.textContent).toBe('')
  })

  it('CopyButton shows Copied after its action resolves, then goes back after 2 s', async () => {
    vi.useFakeTimers()
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    const root = createRoot(host)
    const action = vi.fn(() => Promise.resolve())
    await act(async () => root.render(createElement(CopyButton, { label: 'Copy post 2', action })))
    const button = host.querySelector('button')
    expect(button.getAttribute('aria-label')).toBe('Copy post 2')
    await act(async () => button.click())
    expect(action).toHaveBeenCalled()
    expect(button.getAttribute('aria-label')).toBe('Copied')
    expect(button.querySelector('path').getAttribute('d')).toBe(iconPath('check'))
    expect(host.querySelector('[role="status"]').textContent).toBe('Copied')
    await act(async () => vi.advanceTimersByTime(2000))
    expect(button.getAttribute('aria-label')).toBe('Copy post 2')
    await act(async () => root.unmount())
    vi.useRealTimers()
  })
})
