// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ROUTES } from '../../server/router.js'
import { OPENAPI } from '../../server/openapi.js'
import { openapiDocument } from '../../server/routes/openapi.js'

// Router paths use :id, OpenAPI uses {id}
const toOpenApiPath = (path) => path.replace(/:([A-Za-z]+)/g, '{$1}')

// The admin routes are left out on purpose (decision D18): they are not documented to anyone. So is the admin-only
// changelog (adminOnly, #368).
function routerOperations() {
  return new Set(
    ROUTES.filter((route) => !route.path.startsWith('/admin') && !route.adminOnly).map((route) => `${route.method.toLowerCase()} ${toOpenApiPath(route.path)}`)
  )
}

function documentedOperations() {
  const ops = new Set()
  for (const [path, methods] of Object.entries(OPENAPI.paths)) {
    for (const method of Object.keys(methods)) ops.add(`${method} ${path}`)
  }
  return ops
}

describe('OpenAPI parity', () => {
  it('documents every router route', () => {
    const documented = documentedOperations()
    const missing = [...routerOperations()].filter((op) => !documented.has(op))
    expect(missing).toEqual([])
  })

  it('documents no admin path, and the served document never mentions admin', async () => {
    expect(Object.keys(OPENAPI.paths).filter((path) => path.startsWith('/admin'))).toEqual([])
    expect(ROUTES.filter((route) => route.adminOnly).filter((route) => OPENAPI.paths[route.path]?.[route.method.toLowerCase()])).toEqual([])
    const served = await (await openapiDocument()).text()
    expect(served).not.toMatch(/admin/i)
  })

  it('has no documented operation that the router does not serve', () => {
    const served = routerOperations()
    const stale = [...documentedOperations()].filter((op) => !served.has(op))
    expect(stale).toEqual([])
  })

  it('documents the settings of a preset where they are sent and answered, so a client made from the document can use them', () => {
    const json = (operation, part) => (part === 'request' ? operation.requestBody : operation.responses[200]).content['application/json'].schema.properties
    const rules = OPENAPI.paths['/writing-rules']
    const item = json(rules.patch, 'request').presets.properties.save.items
    expect(item.additionalProperties).toBe(false)
    expect(Object.keys(item.properties).sort()).toEqual(['fix_attempts', 'from', 'language', 'name'])
    for (const shown of [json(rules.get).presets, json(rules.patch).presets, { items: { properties: json(OPENAPI.paths['/writing-rules/check'].post) } }, { items: { properties: json(OPENAPI.paths['/drafts/{id}/rule-check'].get) } }]) expect(shown.items.properties).toMatchObject({ language: expect.anything(), fix_attempts: expect.anything() })
    // The answer of attaching a preset has no settings.
    expect(json(OPENAPI.paths['/drafts/{id}/rule-check/preset'].put).fix_attempts).toBeUndefined()
  })

  it('serves a parseable OpenAPI 3.1 document publicly and cacheably', async () => {
    const res = await openapiDocument()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=300')
    const doc = await res.json()
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.components.securitySchemes.bearerAuth.scheme).toBe('bearer')
  })
})
