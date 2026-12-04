// The words for the `encryption` flag of an account (#391, #764). The flag decides what the encrypt-existing-drafts job does with the plain copy.
export const ENCRYPTION_MODE_LABELS = { shadow: 'Keep a copy and check it (default)', no: 'Skip old drafts', yes: 'Delete the plain copy' }
export const ENCRYPTION_MODES = ['shadow', 'no', 'yes']
