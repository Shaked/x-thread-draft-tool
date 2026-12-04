// The words for the `encryption` flag of an account (#391, #764). The flag decides what the encrypt-existing-drafts job does with the plain copy.
export const ENCRYPTION_MODE_LABELS = { shadow: 'Keep a copy and check it (default)', no: 'Skip old drafts', yes: 'Delete the plain copy' }
export const ENCRYPTION_MODES = ['shadow', 'no', 'yes']

/** "3 encrypted, 1 plain, 2 with a plain copy" from one counts object (`current`, `older`, `plain`, `with_backup`). */
export const countsLine = (counts) => `${counts.current + counts.older} encrypted, ${counts.plain} plain, ${counts.with_backup} with a plain copy`
