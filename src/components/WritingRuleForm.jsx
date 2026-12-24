import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { writingRulesApi } from '../utils/api'
import { RULE_LIMITS, RuleFormatError, checkRule } from '../utils/writingRules/format'
import {
  AI, CHECKERS, CHECKS, EXPECTS, LEVELS, MUSTS, NEW_CATEGORY, NUMBERS, PRESENCES, SCOPE_OPTIONS,
  categoryLabel, countsThread, errorOf, formOf, hasMarks, newExample, newPost, ruleOf
} from '../utils/writingRules/form'
import { unsavedForms } from '../utils/writingRules/unsaved'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Checkbox from '../ui/Checkbox'
import { useConfirm } from '../ui/Dialog'
import Field from '../ui/Field'
import IconButton from '../ui/IconButton'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Section from '../ui/Section'
import SegmentedControl from '../ui/SegmentedControl'
import Select from '../ui/Select'
import Stack from '../ui/Stack'
import Textarea from '../ui/Textarea'
import { useToast } from '../ui/Toast'

const REMOVE = {
  delete: { label: 'Delete rule', done: 'Rule deleted', title: 'Delete this rule?', body: 'You cannot undo this.' },
  reset: { label: 'Reset rule', done: 'Rule reset', title: 'Reset this rule?', body: 'Your changes to this rule are lost.' }
}

/**
 * The form, kept in unsavedForms while it differs from the saved rule. Leaving is never asked about: a swipe back on a phone cannot be
 * stopped, so the text waits for the next time this rule is opened. `version` is the one the text was typed over.
 */
function useKeptForm(rule) {
  const toast = useToast()
  const id = rule?.id ?? 'new'
  const [saved] = useState(() => ({ form: formOf(rule), version: rule?.version }))
  const [kept] = useState(() => unsavedForms.get(id))
  const [form, setForm] = useState((kept ?? saved).form)
  const [restored, setRestored] = useState(kept !== undefined)
  const { version } = restored ? kept : saved
  const changed = JSON.stringify(form) !== JSON.stringify(saved.form)

  useEffect(() => {
    if (!changed) {
      unsavedForms.delete(id)
      return undefined
    }
    unsavedForms.set(id, { form, version })
    const warn = (event) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed, form, id, version])
  useEffect(() => () => {
    if (unsavedForms.has(id)) toast({ message: 'Rule not saved. Open it again to go on.' })
  }, [id, toast])

  const forget = () => unsavedForms.delete(id)
  const discard = () => {
    setForm(saved.form)
    setRestored(false)
  }
  return { form, setForm, version, restored, discard, forget }
}

/** Adds a rule, or edits `rule` (read with its examples). `onReload` reads the rules again after a change made elsewhere. */
export default function WritingRuleForm({ rule, categories, listPath, onReload }) {
  const ask = useConfirm()
  const toast = useToast()
  const navigate = useNavigate()
  const box = useRef(null)
  const { form, setForm, version, restored, discard, forget } = useKeptForm(rule)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const change = (fields) => setForm((now) => ({ ...now, ...fields }))
  const set = (key) => (value) => change({ [key]: value })
  const errorAt = (field) => (error?.field === field ? error.text : undefined)

  // The wrong field can be far up the page on a phone.
  useEffect(() => {
    if (error) box.current?.querySelector('[aria-invalid="true"]')?.focus()
  }, [error])

  const refuse = (message) => {
    const found = errorOf(message)
    setError(found)
    if (found.field === null) toast({ message: found.text, tone: 'danger' })
  }

  const leave = (message) => {
    forget()
    toast({ message, tone: 'success' })
    navigate(listPath)
  }

  const save = async () => {
    if (busy) return
    setError(null)
    const fields = ruleOf(form)
    try {
      checkRule(fields)
    } catch (wrong) {
      if (!(wrong instanceof RuleFormatError)) throw wrong
      refuse(wrong.message)
      return
    }
    setBusy(true)
    try {
      await writingRulesApi.save(rule ? { id: rule.id, version, ...fields } : fields)
      leave('Rule saved')
    } catch (failed) {
      setBusy(false)
      if (failed.status === 412) {
        const newest = await ask({ title: 'This rule changed elsewhere', body: 'Load the newest version? What you typed here is lost.', confirmLabel: 'Load newest', tone: 'danger' })
        if (newest) {
          forget()
          onReload()
        }
      } else if (failed.status === 404) refuse('This rule does not exist any more.')
      else if (failed.status >= 400 && failed.status < 500) refuse(failed.message)
      else toast({ message: 'Could not save the rule. Try again.', tone: 'danger' })
    }
  }

  const removal = rule && (rule.default_key === null ? REMOVE.delete : rule.changed ? REMOVE.reset : null)
  const remove = async () => {
    if (busy || !(await ask({ title: removal.title, body: removal.body, confirmLabel: removal.label, tone: 'danger' }))) return
    setBusy(true)
    try {
      await writingRulesApi.remove(rule.id)
      leave(removal.done)
    } catch (failed) {
      // Already deleted somewhere else.
      if (failed.status === 404) return leave(removal.done)
      setBusy(false)
      toast({ message: `Could not ${removal.label.toLowerCase()}. Try again.`, tone: 'danger' })
    }
  }

  const byAi = form.checker === AI
  return (
    <Page width="narrow">
      <PageHeader
        title={rule ? 'Edit rule' : 'New rule'}
        back={{ to: listPath, label: 'Back to rules' }}
        actions={<Button variant="primary" icon="check" ariaLabel="Save rule" loading={busy} onClick={save}>Save rule</Button>}
      />
      <div ref={box}>
        <Stack gap={8}>
          <Stack gap={4}>
            {restored && (
              <Banner actions={<Button size="sm" onClick={discard}>Discard changes</Button>}>These changes are not saved yet.</Banner>
            )}
            <Field label="Name" error={errorAt('title')}>
              <Input value={form.title} maxLength={RULE_LIMITS.title} onChange={set('title')} />
            </Field>
            <SegmentedControl legend="Checked by" value={form.checker} options={CHECKERS} onChange={set('checker')} />
            {byAi ? (
              <Field label="Question" help="A post passes when the answer is yes." error={errorAt('config.question')}>
                <Textarea value={form.question} maxLength={RULE_LIMITS.question} onChange={set('question')} />
              </Field>
            ) : (
              <>
                <Field label="Check">
                  <Select value={form.check} options={CHECKS} onChange={set('check')} />
                </Field>
                <CheckFields form={form} set={set} errorAt={errorAt} />
              </>
            )}
            {!countsThread(form) && (
              <Field label="Applies to" error={errorAt('scope')}>
                <Select value={form.scope} options={SCOPE_OPTIONS} onChange={set('scope')} />
              </Field>
            )}
            <SegmentedControl legend="A broken rule is" value={form.severity} options={LEVELS} onChange={set('severity')} />
            <Field label="Category">
              <Select
                value={form.category}
                options={[...categories.map((value) => ({ value, label: categoryLabel(value) })), { value: NEW_CATEGORY, label: 'New category' }]}
                onChange={set('category')}
              />
            </Field>
            {form.category === NEW_CATEGORY && (
              <Field label="Category name" error={errorAt('category')}>
                <Input value={form.newCategory} maxLength={RULE_LIMITS.category} onChange={set('newCategory')} />
              </Field>
            )}
            <Field label="Description (optional)" error={errorAt('description')}>
              <Textarea value={form.description} maxLength={RULE_LIMITS.description} onChange={set('description')} />
            </Field>
          </Stack>
          <Examples form={form} onChange={set('examples')} errorAt={errorAt} />
          {removal && (
            <Inline>
              <Button variant="danger-quiet" onClick={remove}>{removal.label}</Button>
            </Inline>
          )}
        </Stack>
      </div>
    </Page>
  )
}

/** The fields of the chosen check of the app. Many checks have none. */
function CheckFields({ form, set, errorAt }) {
  if (NUMBERS[form.check]) {
    const { label, key } = NUMBERS[form.check]
    return (
      <Field label={label} error={errorAt(`config.${key}`)}>
        <Input type="number" value={form.number} onChange={set('number')} />
      </Field>
    )
  }
  if (form.check === 'banned_words') {
    return (
      <>
        <Field label="Words or phrases" help="One on each line." error={errorAt('config.words')}>
          <Textarea value={form.words} autoCapitalize="off" onChange={set('words')} />
        </Field>
        <Checkbox checked={form.part} onChange={set('part')}>Find them inside longer words too</Checkbox>
        {!form.part && <Checkbox checked={form.prefixes} onChange={set('prefixes')}>Find them after a Hebrew prefix too</Checkbox>}
      </>
    )
  }
  if (form.check === 'bullet_style') {
    return (
      <Field label="Allowed bullet" error={errorAt('config.marker')}>
        <Input value={form.marker} maxLength={RULE_LIMITS.marker} onChange={set('marker')} />
      </Field>
    )
  }
  if (form.check === 'continuation_marker') {
    return (
      <>
        <Field label="Markers" help="One on each line." error={errorAt('config.markers')}>
          <Textarea value={form.markers} autoCapitalize="off" onChange={set('markers')} />
        </Field>
        <Field label="Use">
          <Select value={form.presence} options={PRESENCES} onChange={set('presence')} />
        </Field>
      </>
    )
  }
  if (form.check === 'regex') {
    return (
      <>
        <Field label="Pattern" help="Lookahead and backreferences do not work here." error={errorAt('config.pattern')}>
          <Input value={form.pattern} maxLength={RULE_LIMITS.pattern} dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={set('pattern')} />
        </Field>
        <Checkbox checked={form.ignoreCase} onChange={set('ignoreCase')}>Ignore upper and lower case</Checkbox>
        <Field label="A post breaks the rule when">
          <Select value={form.must} options={MUSTS} onChange={set('must')} />
        </Field>
      </>
    )
  }
  return null
}

function Examples({ form, onChange, errorAt }) {
  const { examples } = form
  const edit = (key, fields) => onChange(examples.map((example) => (example.key === key ? { ...example, ...fields } : example)))
  return (
    <Section title="Examples" description="Posts that show what the rule should pass and what it should catch.">
      {examples.map((example, i) => (
        <Card key={example.key}>
          <Section
            title={`Example ${i + 1}`}
            headingLevel={3}
            actions={<IconButton icon="trash" variant="danger" label={`Remove example ${i + 1}`} onClick={() => onChange(examples.filter((one) => one !== example))} />}
          >
            <Field label="Expected result" error={errorAt(`examples[${i}].expect`)}>
              <Select value={example.expect} options={EXPECTS} onChange={(expect) => edit(example.key, { expect })} />
            </Field>
            {example.posts.map((post, p) => (
              <Field key={post.key} label={`Post ${p + 1}`} error={errorAt(`examples[${i}].posts[${p}]`)}>
                <Textarea
                  value={post.text}
                  maxLength={RULE_LIMITS.examplePost}
                  onChange={(text) => edit(example.key, { posts: example.posts.map((one) => (one === post ? { ...one, text } : one)) })}
                />
              </Field>
            ))}
            {hasMarks(form) && (
              <Field label="Open marks" error={errorAt(`examples[${i}].open_marks`)}>
                <Input type="number" value={example.marks} onChange={(marks) => edit(example.key, { marks })} />
              </Field>
            )}
            <Inline>
              {example.posts.length < RULE_LIMITS.examplePosts && (
                <Button size="sm" variant="ghost" ariaLabel={`Add post to example ${i + 1}`} onClick={() => edit(example.key, { posts: [...example.posts, newPost()] })}>Add post</Button>
              )}
              {example.posts.length > 1 && (
                <Button size="sm" variant="ghost" ariaLabel={`Remove last post of example ${i + 1}`} onClick={() => edit(example.key, { posts: example.posts.slice(0, -1) })}>Remove last post</Button>
              )}
            </Inline>
          </Section>
        </Card>
      ))}
      {examples.length < RULE_LIMITS.examples && (
        <Inline>
          <Button onClick={() => onChange([...examples, newExample()])}>Add example</Button>
        </Inline>
      )}
    </Section>
  )
}
