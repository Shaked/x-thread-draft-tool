import { useId, useState } from 'react'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Icon from '../ui/Icon'
import './LockNotice.css'

// #398: the sentences of plan docs/plans/revisions-and-encryption.md section 3.4 for a locked draft, word for word, in the
// page's language (English or Hebrew). The "30 days" sentence of the details is left out: the plan allows it only once
// the Neon preview-branch question is checked, and it is not checked yet.
export const LOCK_TEXT = {
  en: {
    short: 'Locked: your browser encrypts this draft before it is saved. Only you, and people you send a share link to, can open it. We, including the app\'s owner and admin, cannot read what you write in it while the app runs its public code. Text and images an AI app adds pass through our server.',
    details: 'Your browser locks this draft with a key that only your passphrase or recovery code can open. Our server keeps the locked copy, and your key only in locked form. AI apps you connected can add text, but they cannot read this draft; what they add, and any image added from a link, passes through our server and is not covered by this promise. If you lose both your passphrase and your recovery code, nobody can open it, not even us. This holds as long as the app runs the public code on GitHub.',
    label: 'Locked',
    more: 'Details',
    less: 'Hide details'
  },
  he: {
    short: 'נעול: הדפדפן שלך מצפין את הטיוטה הזאת לפני שהיא נשמרת. רק את/ה, ומי ששלחת לו קישור שיתוף, יכולים לפתוח אותה. אנחנו, כולל הבעלים והמנהל של האפליקציה, לא יכולים לקרוא את מה שכתבת בה, כל עוד האפליקציה מריצה את הקוד הציבורי שלה. טקסט ותמונות שאפליקציית AI מוסיפה עוברים דרך השרת שלנו.',
    details: 'הדפדפן שלך נועל את הטיוטה עם מפתח שרק הסיסמה שלך או קוד השחזור יכולים לפתוח. השרת שלנו שומר את העותק הנעול, ואת המפתח שלך רק בצורה נעולה. אפליקציות AI שחיברת יכולות להוסיף טקסט, אבל הן לא יכולות לקרוא את הטיוטה; מה שהן מוסיפות, וכל תמונה שנוספת מקישור, עובר דרך השרת שלנו ולא מכוסה בהבטחה הזאת. אם תאבד/י גם את הסיסמה וגם את קוד השחזור, אף אחד לא יוכל לפתוח אותה, גם לא אנחנו. זה נכון כל עוד האפליקציה מריצה את הקוד הציבורי שב-GitHub.',
    label: 'נעול',
    more: 'פרטים',
    less: 'הסתרת הפרטים'
  }
}

// The page's language, as the rest of the app reads it (`<html lang>`), not the browser's.
const langOf = () => (typeof document !== 'undefined' && /^he\b/i.test(document.documentElement.lang || '') ? 'he' : 'en')

/**
 * The lock icon and the short sentence under a locked draft's title; "Details" shows the long sentence. On a phone it starts
 * collapsed: the icon and the first word of the short sentence, and "Details" shows both sentences.
 */
export default function LockNotice({ show = true, lang = langOf() }) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  if (!show) return null
  const text = LOCK_TEXT[lang] ?? LOCK_TEXT.en
  return (
    <div className={`lock-notice${open ? ' is-open' : ''}`} lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <Banner
        tone="info"
        role="none"
        actions={
          <Button variant="ghost" size="sm" expanded={open} controls={open ? detailsId : undefined} onClick={() => setOpen(!open)}>
            {open ? text.less : text.more}
          </Button>
        }
      >
        <p className="lock-notice__label"><Icon name="lock" /> {text.label}</p>
        <p className="lock-notice__short"><Icon name="lock" /> {text.short}</p>
        {open && <p id={detailsId}>{text.details}</p>}
      </Banner>
    </div>
  )
}
