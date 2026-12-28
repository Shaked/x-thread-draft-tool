import { useLayoutEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Button from '../../ui/Button'
import Page from '../../ui/Page'
import PageHeader from '../../ui/PageHeader'
import Select from '../../ui/Select'
import SideLayout from '../../ui/SideLayout'
import SignInAgain from '../../components/admin/SignInAgain'
import AdminAuditPage from './AdminAuditPage'
import AdminMetricsPage from './AdminMetricsPage'
import AdminFlagsPage from './AdminFlagsPage'
import AdminKeysPage from './AdminKeysPage'
import AdminStatsPage from './AdminStatsPage'
import AdminUserPage from './AdminUserPage'
import AdminUsersPage from './AdminUsersPage'
import ChangelogPage from '../ChangelogPage'

export default function AdminLayout() {
  const pathname = useLocation().pathname.replace(/\/$/, '')
  const navigate = useNavigate()
  const [usersPlace, rememberUsers] = useState(null)
  const timeWindow = useState('24h')
  const deliveryWindow = useState('24h')
  const [auditAction, setAuditAction] = useState('all')
  const sections = [
    { path: '', label: 'Statistics', page: <AdminStatsPage /> },
    { path: 'metrics', label: 'Metrics', page: <AdminMetricsPage timeWindow={timeWindow} deliveryWindow={deliveryWindow} /> },
    { path: 'flags', label: 'Feature flags', page: <AdminFlagsPage /> },
    { path: 'keys', label: 'Encryption keys', page: <AdminKeysPage /> },
    { path: 'changelog', label: 'Changelog', page: <ChangelogPage /> },
    { path: 'users', label: 'Users', page: <AdminUsersPage place={usersPlace} remember={rememberUsers} /> },
    { path: 'audit', label: 'Audit log', page: <AdminAuditPage action={auditAction} setAction={setAuditAction} /> }
  ]
  const links = sections.map(({ path, label }) => ({ value: path ? `/admin/${path}` : '/admin', label }))
  const detail = pathname.startsWith('/admin/users/')
  const current = detail ? '/admin/users' : pathname
  const back = detail ? { to: '/admin/users', label: 'Back to users' } : { to: '/', label: 'Back to drafts' }

  useLayoutEffect(() => {
    if (window.scrollY) window.scrollTo(0, 0)
  }, [pathname])

  return (
    <SignInAgain>
      <Page width="wide">
        <PageHeader title="Admin" back={back} />
        <SideLayout
          side={
            <nav aria-label="Admin pages">
              <Select ariaLabel="Admin section" value={current} onChange={navigate} options={links} />
              {links.map(({ value, label }) => (
                <Button key={value} variant="ghost" fullWidth to={value} ariaCurrent={current === value ? 'page' : undefined}>
                  {label}
                </Button>
              ))}
            </nav>
          }
        >
          <Routes>
            {sections.map(({ path, page }) => (
              <Route key={path} path={path} element={page} />
            ))}
            <Route path="users/:id" element={<AdminUserPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </SideLayout>
      </Page>
    </SignInAgain>
  )
}
