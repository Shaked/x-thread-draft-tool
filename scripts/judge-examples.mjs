#!/usr/bin/env node
// Scores Jev (server/judge/jev.js) on examples of the default writing rules, English and Hebrew apart (#1053 Task 4.1). It prints a
// Markdown table of counts and every example Jev got wrong. The examples are ours: no user text is sent. Costs well under a cent.
// Run it by the workflow "Judge examples", which has the key: node scripts/judge-examples.mjs
import { pathToFileURL } from 'node:url'
import { defaultRules } from '../src/utils/writingRules/defaults.js'
import { scoreExamples } from '../src/utils/writingRules/engine.js'
import { judgeExamples } from '../server/judge/rules.js'

// The defaults have few Hebrew examples, so these fill in: at least one that passes and one that fails for each question.
const HEBREW = {
  language_formatting: [],
  voice: [{ expect: 'pass', posts: ['מחקתי בשבוע שעבר חצי מהבדיקות שלנו. שום דבר לא נשבר, והבנייה קצרה ב-4 דקות.'] }],
  thread_structure: [
    { expect: 'pass', posts: ['האפליקציה שלנו נפתחה ב-9 שניות. עכשיו היא נפתחת בשנייה אחת. זה מה ששינינו.', 'קודם הפסקנו לטעון את כל הטיוטות בהתחלה. רק זה חסך 5 שניות.', 'אחר כך העברנו את התמונות למטמון. אם האפליקציה שלך איטית, כדאי למדוד קודם את הפתיחה.'] },
    { expect: 'fail', posts: ['כמה מחשבות על מהירות.', 'יש לנו גם לוגו חדש.', 'האפליקציה הייתה איטית. האפליקציה הייתה איטית כי היא לא הייתה מהירה.'] }
  ],
  clarity: [
    { expect: 'pass', posts: ['הוספנו מטמון: עותק של התשובה שנשמר קרוב, כדי שהאפליקציה לא תשאל פעמיים.'] },
    { expect: 'fail', posts: ['שמנו LRU לפני נתיב הקריאה של ה-RDS כדי לשטח את ה-p99 תחת fan-out.'] }
  ],
  source_fidelity: [
    { expect: 'pass', posts: ['מקור: "בסקר השתתפו 1,200 איש, ו-41% אמרו שהם עובדים מהבית."', 'בסקר של 1,200 איש, 41% אמרו שהם עובדים מהבית.'] },
    { expect: 'fail', posts: ['מקור: "בסקר השתתפו 1,200 איש, ו-41% אמרו שהם עובדים מהבית."', 'רוב האנשים כבר עובדים מהבית, כך לפי סקר.'] }
  ],
  media_consistency: [
    { expect: 'pass', posts: ['עמוד ההגדרות החדש באוויר. אפשר למצוא אותו בתפריט.'] },
    { expect: 'fail', posts: ['תראו את הגרף למטה: המכירות הוכפלו במרץ.'] }
  ]
}
const isHebrew = ({ posts }) => /[֐-׿]/.test(posts.join(''))

/** Every default question twice: with its English examples and with its Hebrew ones. */
export function examplesByLanguage() {
  return defaultRules().filter((rule) => rule.check_type === 'llm_eval').flatMap((rule) => {
    const hebrew = [...rule.examples.filter(isHebrew), ...HEBREW[rule.default_key]]
    return [['English', rule.examples.filter((one) => !isHebrew(one))], ['Hebrew', hebrew]].map(([language, examples]) => ({ ...rule, id: `${rule.default_key} ${language}`, language, examples }))
  })
}

export async function report() {
  const rules = examplesByLanguage()
  const results = await judgeExamples(rules, () => {})
  const lines = ['| Question | Language | Right | Wrong | No clear answer |', '|---|---|---|---|---|']
  const wrong = []
  for (const rule of rules) {
    const answers = results.get(rule.id)
    const { caught, missed, passed, false_alarms: alarms, unscored } = scoreExamples(rule, answers)
    lines.push(`| ${rule.title} | ${rule.language} | ${caught + passed} | ${missed + alarms} | ${unscored} |`)
    rule.examples.forEach(({ expect, posts }, i) => {
      if (answers[i] !== expect) wrong.push(`- ${rule.title}, ${rule.language}: should ${expect}, got ${answers[i]}: ${posts.at(-1)}`)
    })
  }
  return [...lines, '', ...(wrong.length > 0 ? ['Not as expected:', ...wrong] : ['Every example came out as expected.'])].join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log(await report())
