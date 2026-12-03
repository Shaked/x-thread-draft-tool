// The restore message that the editor shows when a History restore cannot start during a lock or unlock swap (History, #734).
// English and Hebrew, picked by the page's language like LockDraftButton (#400).
export const RESTORE_SWAP_TEXT = {
  en: 'This draft is being locked or unlocked. Wait for it to finish, then try again.',
  he: 'הנעילה או ביטול הנעילה של הטיוטה עדיין בתהליך. חכו שזה יסתיים ונסו שוב.'
}

/** 'he' when the page's language is Hebrew, otherwise 'en'. */
export const pageLang = () => (typeof document !== 'undefined' && /^he\b/i.test(document.documentElement.lang || '') ? 'he' : 'en')

/** The restore message in `lang`; an unknown language gets English. */
export function restoreSwapText(lang = pageLang()) {
  return RESTORE_SWAP_TEXT[lang] ?? RESTORE_SWAP_TEXT.en
}
