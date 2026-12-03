// Implements #273 Task H20 (issue #401): the public privacy page shows the lock notice's sentences in English and Hebrew,
// and shows the app menu only to a signed-in visitor. Fake data only; no network.
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PrivacyPage from '../../src/pages/PrivacyPage.jsx'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { LOCK_TEXT } from '../../src/components/LockNotice.jsx'

const USER = { id: '00000000-0000-4000-8000-000000000001', login: 'alice' }

function renderPage(user = null) {
  return render(
    <MemoryRouter>
      <CurrentUserContext.Provider value={user}>
        <PrivacyPage />
      </CurrentUserContext.Provider>
    </MemoryRouter>
  )
}

describe('the privacy page (#401)', () => {
  it('shows the lock notice sentences, short and details, in English and Hebrew', () => {
    renderPage()
    for (const lang of ['en', 'he']) {
      expect(screen.getByText(LOCK_TEXT[lang].short)).toBeInTheDocument()
      expect(screen.getByText(LOCK_TEXT[lang].details)).toBeInTheDocument()
    }
  })

  it('a signed-out visitor sees no app menu and no sign out', () => {
    renderPage()
    expect(screen.getByRole('link', { name: 'Back to the app' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
    expect(screen.queryByText('Sign out')).not.toBeInTheDocument()
  })

  it('a signed-in visitor sees the app menu', () => {
    renderPage(USER)
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument()
  })
})
