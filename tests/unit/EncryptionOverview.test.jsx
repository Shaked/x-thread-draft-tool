import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EncryptionOverview from '../../src/pages/admin/EncryptionOverview.jsx'
import { adminApi } from '../../src/utils/api'

// Fake counts and logins only. The server is mocked.
vi.mock('../../src/utils/api', () => ({ adminApi: { encryptionStats: vi.fn(), setUserEncryption: vi.fn() } }))

const counts = (extra = {}) => ({ rows: 2, plain: 0, current: 2, older: 0, with_backup: 2, locked_with_backup: 1, ...extra })
const stats = () => ({
  modes: { shadow: 1, no: 0, yes: 0 },
  tables: { drafts: counts(), draft_revisions: counts(), draft_post_versions: counts() },
  total: counts(),
  users: [{ id: '00000000-0000-4000-8000-000000000001', login: 'bob', mode: 'shadow', tables: {}, total: counts() }],
  users_truncated: false
})

describe('encryption overview (admin)', () => {
  beforeEach(() => {
    adminApi.encryptionStats.mockResolvedValue(stats())
    adminApi.setUserEncryption.mockResolvedValue({ id: 'x', login: 'bob', mode: 'yes', changed: true })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the plain copy of locked drafts', async () => {
    render(<EncryptionOverview />)
    expect((await screen.findAllByText('Plain copy of locked')).length).toBeGreaterThan(0)
  })

  it('choosing a mode only opens the dialog; nothing is saved until the exact login is typed', async () => {
    const user = userEvent.setup()
    render(<EncryptionOverview />)
    await user.selectOptions(await screen.findByRole('combobox'), 'yes')
    expect(adminApi.setUserEncryption).not.toHaveBeenCalled()
    const confirm = await screen.findByRole('button', { name: 'Save' })
    await user.type(screen.getByLabelText(/Type the login/), 'bo')
    await user.click(confirm)
    expect(adminApi.setUserEncryption).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText(/Type the login/), 'b')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(adminApi.setUserEncryption).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001', 'yes', 'bob'))
  })

  it('Cancel saves nothing', async () => {
    const user = userEvent.setup()
    render(<EncryptionOverview />)
    await user.selectOptions(await screen.findByRole('combobox'), 'no')
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(adminApi.setUserEncryption).not.toHaveBeenCalled()
  })
})
