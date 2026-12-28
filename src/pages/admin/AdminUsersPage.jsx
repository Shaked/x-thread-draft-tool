import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Badge from '../../ui/Badge'
import Button from '../../ui/Button'
import Field from '../../ui/Field'
import Input from '../../ui/Input'
import RetryBanner from '../../ui/RetryBanner'
import Select from '../../ui/Select'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import Table from '../../ui/Table'
import { adminApi } from '../../utils/api'

const LOGIN_PREFIX = /^[A-Za-z0-9-]{1,39}$/

const STATUSES = [
  { value: 'all', label: 'All users' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' }
]

const COLUMNS = [
  { key: 'login', label: 'Login' },
  { key: 'name', label: 'Name' },
  { key: 'status', label: 'Status' },
  { key: 'created', label: 'Created' },
  { key: 'active', label: 'Last active' },
  { key: 'drafts', label: 'Drafts', compact: true },
  { key: 'posts', label: 'Posts', compact: true },
  { key: 'tokens', label: 'Tokens', compact: true },
  { key: 'apps', label: 'Apps', compact: true },
  { key: 'mcp', label: 'App calls, 7 days' }
]

const day = (value) => (value ? <time dir="ltr" dateTime={value}>{String(value).slice(0, 10)}</time> : 'unknown')

const rowOf = (user, login) => ({
  id: user.id,
  login,
  name: <span dir="auto">{user.name ?? 'unknown'}</span>,
  status: user.suspended_at ? <Badge tone="danger">Suspended</Badge> : <Badge tone="success">Active</Badge>,
  created: day(user.created_at),
  active: day(user.last_active_at),
  drafts: user.drafts,
  posts: user.posts,
  tokens: user.api_tokens_active,
  apps: user.connected_apps,
  mcp: user.mcp_calls_7d
})

const EMPTY = { status: 'loading', users: [], pages: 0, next: null }

function useUserPages(place) {
  const [query, setQuery] = useState({ filter: place?.filter ?? { q: '', status: 'all' }, pages: place?.pages ?? 1 })
  const [state, setState] = useState(EMPTY)

  useEffect(() => {
    let live = true
    const load = async () => {
      let cursor = query.cursor
      const users = []
      let pages = 0
      do {
        const result = await adminApi.users({ ...query.filter, cursor })
        if (!live) return
        users.push(...result.users)
        cursor = result.next_cursor
        pages++
      } while (cursor && pages < query.pages)
      setState((old) => ({
        status: 'ready',
        users: query.cursor ? [...old.users, ...users] : users,
        pages: query.cursor ? old.pages + pages : pages,
        next: cursor
      }))
    }
    load().catch(() => {
      if (live) setState((old) => ({ ...old, status: 'error' }))
    })
    return () => { live = false }
  }, [query])

  const fetchPage = (next) => {
    setState((old) => next.cursor ? { ...old, status: 'more' } : EMPTY)
    setQuery(next)
  }

  return {
    ...state,
    filter: query.filter,
    search: (filter) => fetchPage({ filter, pages: 1 }),
    retry: () => fetchPage({ ...query }),
    more: () => fetchPage({ filter: query.filter, cursor: state.next, pages: 1 })
  }
}

export default function AdminUsersPage({ place, remember }) {
  const [draft, setDraft] = useState(place?.draft ?? '')
  const [anchor] = useState(place?.anchor)
  const target = useRef(null)
  const restored = useRef(false)
  const { users, pages, status, next, filter, search, more, retry } = useUserPages(place)

  useLayoutEffect(() => {
    if (status !== 'ready' || !anchor || restored.current) return
    restored.current = true
    const link = target.current?.closest('a')
    if (link) {
      link.focus({ preventScroll: true })
      window.scrollBy(0, link.getBoundingClientRect().top - anchor.top)
    } else {
      window.scrollTo(0, anchor.scrollY)
    }
  }, [anchor, status])

  const refilter = (nextFilter) => {
    restored.current = true
    remember({ draft, filter: nextFilter })
    search(nextFilter)
  }

  const onOpen = (event, id) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const top = event.currentTarget.getBoundingClientRect().top
    remember({ draft, filter, pages, anchor: { id, top, scrollY: window.scrollY } })
  }

  const invalid = draft !== '' && !LOGIN_PREFIX.test(draft)
  const submit = (event) => {
    event.preventDefault()
    if (!invalid) refilter({ ...filter, q: draft })
  }

  return (
    <Stack gap={6}>
      <form onSubmit={submit} role="search" aria-label="Find users">
        <Field label="Login starts with" error={invalid ? 'Use 1 to 39 letters, digits or hyphens.' : undefined}>
          <Input value={draft} onChange={setDraft} maxLength={39} dir="ltr" />
        </Field>
        <Field label="Status">
          <Select value={filter.status} onChange={(status) => refilter({ ...filter, status })} options={STATUSES} />
        </Field>
        <Button type="submit" variant="secondary" disabled={invalid}>Search</Button>
      </form>
      {status === 'loading' && <Skeleton variant="card" lines={3} />}
      {users.length > 0 && (
        <Table
          caption="Users"
          columns={COLUMNS}
          rows={users.map((user) => rowOf(user,
            <Button variant="ghost" to={`/admin/users/${user.id}`} onClick={(event) => onOpen(event, user.id)}>
              <bdi ref={user.id === anchor?.id ? target : undefined}>{user.login}</bdi>
            </Button>
          ))}
          rowKey={(row) => row.id}
        />
      )}
      {status === 'ready' && users.length === 0 && <p>No users match.</p>}
      {status === 'error' ? (
        <RetryBanner onRetry={retry}>Could not load the users.</RetryBanner>
      ) : next && (
        <Button variant="secondary" loading={status === 'more'} onClick={more}>Load more</Button>
      )}
    </Stack>
  )
}
