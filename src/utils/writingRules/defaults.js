// The writing rules every account starts with (#1053). They live in code: a row is written only when a user changes one, so a new
// account costs no write. A default can be changed, turned off and reset, never deleted. Its public id is always `default:<key>`.
// Raise `version` when any text of a default changes: an answer an AI app gave for the older text is then shown as outdated.
import { checkRule } from './format.js'

const PREFIX = 'default:'

const question = (default_key, version, rule) => ({ default_key, version, rule: { check_type: 'llm_eval', severity: 'warning', ...rule } })

const DEFAULTS = [
  question('language_formatting', 1, {
    title: 'Clean language and formatting',
    description: 'Spelling, grammar, punctuation and layout are right in the language of the post.',
    category: 'formatting',
    scope: 'post',
    config: {
      question:
        'Is this post free of spelling, grammar and punctuation mistakes, in the language it is written in, and is its layout clean: no stray symbols, no leftover Markdown such as ** or #, no doubled spaces or broken lines? In Hebrew, check gender and number agreement too. Slang and a casual tone are not mistakes.'
    },
    examples: [
      { expect: 'pass', posts: ['We shipped dark mode today. It follows your phone settings.'] },
      { expect: 'pass', posts: ['העלינו היום מצב כהה. הוא עוקב אחרי ההגדרות של הטלפון.'] },
      { expect: 'fail', posts: ['We **shipped** dark mode today , it follow your phone setting.'] },
      { expect: 'fail', posts: ['הגרסה החדש עלתה היום והיא מהיר יותר.'] }
    ]
  }),
  question('voice', 1, {
    title: 'Sounds like a person',
    description: 'The post reads like its author talking, not like a template or an advert.',
    category: 'voice',
    scope: 'post',
    config: {
      question:
        'Does this post sound like a real person wrote it? It fails when it leans on stock phrases ("game changer", "let that sink in", "in today\'s fast-paced world"), empty hype, forced drama, or a formula such as "It\'s not X. It\'s Y." that adds nothing.'
    },
    examples: [
      { expect: 'pass', posts: ['I deleted half of our tests last week. Nothing broke, and builds are 4 minutes faster.'] },
      { expect: 'fail', posts: ["In today's fast-paced world, testing isn't just a task. It's a mindset. Let that sink in."] },
      { expect: 'fail', posts: ['בעולם המהיר של היום, זה לא סתם כלי. זה משנה את כללי המשחק!'] }
    ]
  }),
  question('thread_structure', 1, {
    title: 'The thread holds together',
    description: 'The first post gives a reason to read on, each post adds one thing, and the end closes the idea.',
    category: 'structure',
    scope: 'thread',
    config: {
      question:
        'Does the thread hold together? The first post says what the thread is about and gives a reason to read on, each post adds something new and follows from the one before it, and the last post closes the idea. For a single post, answer only whether it makes one complete point.'
    },
    examples: [
      {
        expect: 'pass',
        posts: ['Our app took 9 seconds to open. Now it takes 1. Here is what we changed.', 'First, we stopped loading every draft at the start. That alone saved 5 seconds.', 'Then we moved the images to a cache. If your app is slow, measure the start first.']
      },
      { expect: 'fail', posts: ['Some thoughts on speed.', 'We also have a new logo.', 'Our app was slow. Our app was slow because it was not fast.'] }
    ]
  }),
  question('clarity', 1, {
    title: 'Clear to a general reader',
    description: 'Someone outside the field gets the point on the first read.',
    category: 'structure',
    scope: 'post',
    config: {
      question:
        'Would a reader from outside the field understand this post on the first read? It fails when it uses a term or a short form that the thread never explains, when it is not clear who or what a word refers to, or when a sentence holds too many ideas.'
    },
    examples: [
      { expect: 'pass', posts: ['We added a cache: a copy of the answer that is kept close by, so the app does not ask twice.'] },
      { expect: 'fail', posts: ['We put an LRU in front of the RDS read path to flatten p99 under fan-out.'] }
    ]
  }),
  question('source_fidelity', 1, {
    title: 'True to its sources',
    description: 'Facts, numbers and quotes match the source the thread is based on.',
    category: 'sources_media',
    scope: 'post',
    config: {
      question:
        'Do the facts, numbers, names and quotes in this post match the source it is based on, with nothing added or made stronger? Judge only against a source you really have: a text the user gave you, a page you read, or a source quoted in the thread. With no source, answer not_applicable; never judge from memory.'
    },
    examples: [
      { expect: 'pass', posts: ['Source: "The survey reached 1,200 people, and 41% said they work from home."', 'In a survey of 1,200 people, 41% said they work from home.'] },
      { expect: 'fail', posts: ['Source: "The survey reached 1,200 people, and 41% said they work from home."', 'Most people now work from home, a survey shows.'] }
    ]
  }),
  question('media_consistency', 1, {
    title: 'Text and media match',
    description: 'What a post says about an image, a video or a quoted post fits what is attached.',
    category: 'sources_media',
    scope: 'post',
    config: {
      question:
        'Does the text of this post fit what is attached to it? It fails when the text points to an image, a video, a chart or a quoted post that is not there, or says something about it that does not fit. With nothing attached and nothing pointed to, it passes. If something is attached that you cannot see, answer not_applicable.'
    },
    examples: [
      { expect: 'pass', posts: ['The new settings page is live. You can find it in the menu.'] },
      { expect: 'fail', posts: ['Look at the chart below: sales doubled in March.'] }
    ]
  }),
  {
    default_key: 'open_marks',
    version: 1,
    rule: {
      title: 'No open marks',
      description: 'Every word you marked for fixing was handled.',
      category: 'workflow',
      scope: 'post',
      check_type: 'deterministic',
      severity: 'warning',
      config: { matcher: 'structure', assert: 'no_open_marks' },
      examples: [
        { expect: 'pass', posts: ['We shipped dark mode today.'], open_marks: 0 },
        { expect: 'fail', posts: ['We shipped dark mode today.'], open_marks: 1 }
      ]
    }
  }
]

/** Every default as a full rule, in order. The checked content is new on each call, so a caller may change it. */
export const defaultRules = () => DEFAULTS.map(({ default_key, version, rule }) => ({ id: `${PREFIX}${default_key}`, default_key, ...checkRule(rule), version }))

/** The key of a public id `default:<key>`, or null when it is not the id of a default. */
export function defaultKeyOf(id) {
  const key = typeof id === 'string' && id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null
  return DEFAULTS.some((one) => one.default_key === key) ? key : null
}
