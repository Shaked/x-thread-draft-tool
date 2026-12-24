import { useCallback, useEffect, useRef, useState } from 'react'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import RetryBanner from '../ui/RetryBanner'
import Section from '../ui/Section'
import Select from '../ui/Select'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import { useToast } from '../ui/Toast'
import { ruleCheckApi, writingRulesApi } from '../utils/api'
import { answerOf, choosePreset, findingsByPost, placeIn, presetFor, stateOf, summaryOf } from '../utils/writingRules/check'
import './RuleCheckPanel.css'

const ALL = ''
const CHANGED = { draft_changed: 'The draft changed. Close this and check again.', rule_changed: 'Your rules changed. Close this and check again.' }
// The server's own words for a refusal (it has a code), else what the caller says.
const wordsOf = (failed, otherwise) => CHANGED[failed.code] ?? (failed.code ? failed.message : otherwise)

// What a rule can look at in the posts.
const contentOf = (posts) => JSON.stringify(posts.map(({ id, text, images, embeddedTweet }) => [id, text, (images ?? []).map((image) => image?.url ?? image), embeddedTweet ?? null]))

/** A locked draft is checked in this browser: its text is never sent, so the questions for an AI are only counted. */
async function checkHere(posts, preset) {
  const [{ rules, presets = [] }, { runRules }, { rulesFor }] = await Promise.all([writingRulesApi.list(), import('../utils/writingRules/engine'), import('../utils/writingRules/format')])
  // As the server chooses: the general rules, and those of the preset. A preset that is gone is refused in the same way.
  const used = rulesFor(rules, preset || undefined)
  if (!used) throw Object.assign(new Error('No rule names this preset.'), { code: 'unknown_preset' })
  const { questions, ...result } = runRules(used, { posts })
  return { ...result, questions: [], notAsked: questions.length, judge_on: false, presets: presets.map((one) => one.name) }
}

/** The check of the draft, read once when the panel opens. */
function useCheck({ draftId, posts, locked, flush }) {
  const [check, setCheck] = useState(null)
  const [failure, setFailure] = useState(null)
  // The posts that were checked: another app can change the draft while the panel is open.
  const [checked, setChecked] = useState(null)
  const [preset, setPreset] = useState(() => presetFor(draftId))
  // The names from the last answer: the chooser stays while a check loads.
  const [presets, setPresets] = useState([])
  // Goes up with every check that starts. An answer that comes back after a later check started is dropped.
  const run = useRef(0)
  const choose = useCallback((name) => {
    choosePreset(draftId, name)
    setPreset(name)
  }, [draftId])
  const latest = useRef(null)
  useEffect(() => {
    latest.current = { posts, flush }
  })
  const load = useCallback(async () => {
    const mine = (run.current += 1)
    setCheck(null)
    setFailure(null)
    try {
      if (!locked && (await latest.current.flush()) !== true) return setFailure('Your edits are not saved yet, so nothing was checked. Try again, or close this to see why.')
      const { posts: now } = latest.current
      const answer = await (locked ? checkHere(now, preset) : ruleCheckApi.read(draftId, preset))
      if (mine !== run.current) return undefined
      setChecked(contentOf(now))
      setPresets(answer.presets ?? [])
      setCheck(answer)
    } catch (failed) {
      if (mine !== run.current) return undefined
      // The preset was renamed or its last rule is gone: check with the general rules, which loads again.
      if (failed.code === 'unknown_preset' && preset !== '') return choose('')
      setFailure(wordsOf(failed, 'Could not check the draft.'))
    }
    return undefined
  }, [draftId, locked, preset, choose])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the check runs when the panel opens
    load()
  }, [load])
  /** For an answer that takes long (Jev): a function that shows it, unless another check started meanwhile. */
  const whenCurrent = useCallback(() => {
    const mine = run.current
    return (answer) => mine === run.current && setCheck(answer)
  }, [])
  return { check, whenCurrent, failure, load, preset, presets, choose, changed: check !== null && checked !== contentOf(posts) }
}

/** What the panel of "Check rules" shows. `onGo({ index, range })` closes it and goes to that post. */
export default function RuleCheckPanel({ draftId, posts, locked, flush, onGo }) {
  const toast = useToast()
  const { check, whenCurrent, failure, load, preset, presets, choose, changed } = useCheck({ draftId, posts, locked, flush })
  const go = (row) => {
    const place = placeIn(posts, row)
    if (place) onGo(place)
    else toast({ message: 'This post is not in the draft any more.' })
  }
  // "Try again" goes away when it is pressed, so the focus moves to the panel first.
  const box = useRef(null)
  const again = () => {
    box.current?.focus()
    load()
  }
  return (
    <div ref={box} tabIndex={-1} className="rule-check">
      <Stack gap={6}>
        {presets.length > 0 && (
          <Field label="Preset" help="The rules for one kind of writing, added to the general rules.">
            <Select
              // The name as the account writes it now: the kept choice can differ by case.
              value={presets.find((name) => name.toLowerCase() === preset.toLowerCase()) ?? preset}
              options={[{ value: '', label: 'General rules only' }, ...presets.map((name) => ({ value: name, label: name }))]}
              onChange={choose}
            />
          </Field>
        )}
        {changed ? <RetryBanner onRetry={again}>The draft changed after this check.</RetryBanner> : failure ? <RetryBanner onRetry={again}>{failure}</RetryBanner> : check === null ? <Skeleton lines={4} /> : <Result {...{ draftId, posts, check, whenCurrent, preset }} onGo={go} />}
      </Stack>
    </div>
  )
}

function Result({ draftId, posts, check, whenCurrent, preset, onGo }) {
  const summary = summaryOf(check)
  // What needs a look comes first, in the order of the summary.
  const order = ['fail', 'unsure', 'open', 'pass']
  const questions = [...check.questions].sort((a, b) => order.indexOf(stateOf(a)) - order.indexOf(stateOf(b)))
  return (
    <Stack gap={6}>
      <div className="rule-check__summary" data-outcome={summary.outcome}>
        <Banner tone={summary.tone}>{summary.text}</Banner>
      </div>
      {findingsByPost(check.findings).map(({ index, findings }) => (
        <Section key={index ?? 'thread'} title={index === null ? 'The whole thread' : `Post ${index}`} headingLevel={3}>
          <Rows rows={findings.map((one) => ({ ...one, quote: one.match, text: one.message }))} onGo={onGo} />
        </Section>
      ))}
      {check.questions.length > 0 && (
        <Section title="Questions for an AI" headingLevel={3}>
          {check.judge_on && <Judge draftId={draftId} version={check.version} posts={posts} preset={preset} whenCurrent={whenCurrent} />}
          {questions.map((question) => <Question key={question.rule_id} question={question} posts={posts} onGo={onGo} />)}
        </Section>
      )}
    </Stack>
  )
}

/** Asks Jev about the whole thread or one post. */
function Judge({ draftId, version, posts, preset, whenCurrent }) {
  const [post, setPost] = useState(ALL)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(null)
  const ask = async () => {
    if (busy) return
    setBusy(true)
    setFailure(null)
    const show = whenCurrent()
    try {
      show(await ruleCheckApi.ask(draftId, { version, ...(preset ? { preset } : {}), ...(post === ALL ? {} : { post_id: post }) }))
    } catch (failed) {
      setFailure(wordsOf(failed, 'Jev did not answer. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  const options = [{ value: ALL, label: 'The whole thread' }, ...posts.map((one, i) => ({ value: one.id, label: `Post ${i + 1}` }))]
  return (
    <Stack gap={3}>
      <Field label="Ask Jev about" help="Jev is an outside service. It gets the text of the posts and the questions.">
        <Select value={post} options={options} onChange={setPost} />
      </Field>
      <Inline>
        <Button loading={busy} onClick={ask}>Judge</Button>
      </Inline>
      {failure && <Banner tone="danger" role="alert">{failure}</Banner>}
    </Stack>
  )
}

function Question({ question, posts, onGo }) {
  // An old or half answer says nothing once another judge's current answer passed the question.
  const shown = stateOf(question) === 'pass' ? question.answers.filter((one) => one.status === 'current') : question.answers
  return (
    <div className="rule-check__question">
      <p className="rule-check__title"><bdi>{question.title}</bdi></p>
      {question.answers.length === 0 && <Inline><Badge>No answer yet</Badge></Inline>}
      {shown.map((answer) => {
        const { judge, badge, tone, partial, rows } = answerOf(answer, posts)
        return (
          <div key={answer.judge}>
            <Inline>
              <span>{judge}</span>
              <Badge tone={tone}>{badge}</Badge>
              {partial && <span className="rule-check__note">Judge the whole thread to complete this</span>}
            </Inline>
            {rows.length > 0 && <Rows rows={rows.map((row) => ({ title: row.post_id === null ? 'The whole thread' : row.post_index === null ? 'A removed post' : `Post ${row.post_index}`, ...row }))} onGo={onGo} />}
          </div>
        )
      })}
    </div>
  )
}

/** Rows of { title, text, quote, severity, post_id, posts }. One about a post is a button that goes there; one about several has a button for each. */
function Rows({ rows, onGo }) {
  return (
    <ul className="rule-check__rows">
      {rows.map((row, i) => {
        const body = (
          <>
            <span className="rule-check__line">
              <span className="rule-check__title"><bdi>{row.title}</bdi></span>
              {row.severity && <Badge tone={row.severity === 'error' ? 'danger' : 'warning'}>{row.severity === 'error' ? 'Error' : 'Warning'}</Badge>}
            </span>
            {row.text && <span className="rule-check__note"><bdi>{row.text}</bdi></span>}
            {row.posts && <Inline>{row.posts.map((one) => <Button key={one.post_id} size="sm" onClick={() => onGo(one)}>{one.post_index === null ? 'A removed post' : `Post ${one.post_index}`}</Button>)}</Inline>}
            {row.quote && <bdi className="rule-check__quote">{row.quote}</bdi>}
          </>
        )
        return (
          <li key={i}>
            {row.post_id === null ? <div className="rule-check__row">{body}</div> : <button type="button" className="rule-check__row rule-check__row--link" onClick={() => onGo(row)}>{body}</button>}
          </li>
        )
      })}
    </ul>
  )
}
