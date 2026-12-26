import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { writingRulesApi } from '../utils/api'
import { categoriesOf, categoryLabel, testOf, testSummary, AI, LEVELS, SCOPE_OPTIONS } from '../utils/writingRules/form'
import { presetNamed, rulesFor } from '../utils/writingRules/format'
import { raiseKeptVersion, switchesDone, waitForSwitch } from '../utils/writingRules/unsaved'
import { useViewAs } from '../utils/viewAs'
import WritingRuleForm from '../components/WritingRuleForm'
import WritingRulePreset from '../components/WritingRulePreset'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import { List, ListItem } from '../ui/List'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import RetryBanner from '../ui/RetryBanner'
import Section from '../ui/Section'
import Select from '../ui/Select'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import Switch from '../ui/Switch'
import { useToast } from '../ui/Toast'

const RULES = '/settings/rules'
const PRESET = `${RULES}/preset`
const labelOf = (options, value) => options.find((option) => option.value === value)?.label

/**
 * /settings/rules, /settings/rules/new and /settings/rules/<id> (#1053), and with `presets` /settings/rules/preset (a new
 * one) and /settings/rules/preset/<name>. Behind the flag `writing_rules` (src/App.jsx).
 */
export default function WritingRulesPage({ presets = false }) {
  const { id, preset } = useParams()
  const viewing = useViewAs()
  if (viewing) {
    return (
      <Page width="narrow">
        <PageHeader title="Writing rules" back={{ to: '/', label: 'Back to drafts' }} />
        <Banner role="none">Viewing as {viewing.login} cannot open writing rules.</Banner>
      </Page>
    )
  }
  if (presets) return <PresetEditor key={preset ?? ''} preset={preset} />
  return id === undefined ? <RuleList /> : <RuleEditor key={id} id={id} />
}

/** The rules of the account: null while they load. `judgeOn`: the server can ask Jev. `load` asks again. */
function useRules(options) {
  const [rules, setRules] = useState(null)
  const [judgeOn, setJudgeOn] = useState(false)
  // Every preset of the account, the default one first.
  const [presets, setPresets] = useState([])
  const [failed, setFailed] = useState(false)
  const examples = options?.examples ?? false
  const load = useCallback(() => {
    setFailed(false)
    setRules(null)
    return switchesDone().then(() => writingRulesApi.list({ examples })).then((data) => {
      setJudgeOn(data.judge_on === true)
      setPresets(data.presets)
      setRules(data.rules)
    }, () => setFailed(true))
  }, [examples])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load of the page
    load()
  }, [load])
  return { rules, setRules, presets, judgeOn, failed, load }
}

function Loading({ failed, load }) {
  return failed ? <RetryBanner onRetry={load}>Could not load your writing rules.</RetryBanner> : <Skeleton variant="row" lines={4} />
}

function RuleList() {
  const { rules, setRules, presets, judgeOn, failed, load } = useRules()
  return (
    <Page width="narrow">
      <PageHeader title="Writing rules" back={{ to: '/', label: 'Back to drafts' }} actions={<Button variant="primary" icon="plus" ariaLabel="New rule" to={`${RULES}/new`}>New rule</Button>} />
      {rules === null ? <Loading failed={failed} load={load} /> : <Categories rules={rules} setRules={setRules} presets={presets} judgeOn={judgeOn} />}
    </Page>
  )
}

function Categories({ rules, setRules, presets, judgeOn }) {
  const toast = useToast()
  const [saving, setSaving] = useState([])

  const turn = async (rule, enabled) => {
    const show = (value) => setRules((all) => all.map((one) => (one.id === rule.id ? { ...one, enabled: value } : one)))
    show(enabled)
    setSaving((ids) => [...ids, rule.id])
    const sent = writingRulesApi.save({ id: rule.id, enabled }).then(({ saved }) => raiseKeptVersion(rule.id, saved[0].version))
    waitForSwitch(sent)
    try {
      await sent
    } catch {
      show(!enabled)
      toast({ message: `Could not turn the rule ${enabled ? 'on' : 'off'}. Try again.`, tone: 'danger' })
    } finally {
      setSaving((ids) => ids.filter((id) => id !== rule.id))
    }
  }

  const [tests, setTests] = useState(null)
  const [incomplete, setIncomplete] = useState(false) // a request of the last test did not work
  const [testing, setTesting] = useState(false)
  const idsOf = (byAi) => rules.filter((rule) => (rule.check_type === AI) === byAi).map((rule) => rule.id)
  const runTests = async () => {
    if (testing) return
    setTesting(true)
    const app = await writingRulesApi.test(idsOf(false))
    // Jev comes second: its calls are counted, so it is not asked when the app cannot test.
    const jev = judgeOn && !app.error ? await writingRulesApi.test(idsOf(true), { judge: true }) : { results: {} }
    const failed = app.error ?? jev.error
    if (failed) {
      // 404: a rule in the list was deleted somewhere else. A limit of the judge has its own words; "nothing was stored" would be wrong here.
      const limited = jev.error?.code && jev.error.code !== 'judge_failed'
      const words = failed.status === 404 ? 'Your rules changed elsewhere. Load the page again.' : limited ? failed.message : 'Could not test every rule. Try again.'
      toast({ message: words, tone: 'danger' })
    }
    const results = Object.entries({ ...app.results, ...jev.results })
    if (results.length > 0) {
      setTests(Object.fromEntries(results.map(([id, result]) => [id, testOf(result)])))
      setIncomplete(Boolean(failed))
    }
    setTesting(false)
  }
  const summary = tests && testSummary(Object.values(tests), rules.filter((rule) => !tests[rule.id]).length, incomplete)

  // '' shows every rule; a preset shows its rules, which are what a check of a draft with it uses.
  const [preset, setPreset] = useState('')
  const main = presets[0].name
  const shown = preset ? rulesFor(rules, preset, main) : rules
  const groups = categoriesOf(shown)
    .map((category) => ({ category, own: shown.filter((rule) => rule.category === category) }))
    .filter(({ own }) => own.length > 0)
  return (
    <Stack gap={8}>
      <Stack gap={4}>
        <Inline>
          <Button loading={testing} onClick={runTests}>Test rules</Button>
        </Inline>
        {judgeOn && idsOf(true).length > 0 && <p>Sends every rule checked by an AI, on or off, with its examples, to Jev, an outside service.</p>}
        {summary && <Banner tone={summary.tone}>{summary.text}</Banner>}
      </Stack>
      <Section
        title="Presets"
        description="A preset holds the rules for one kind of writing, such as an X thread in Hebrew."
        actions={<Button size="sm" to={PRESET}>New preset</Button>}
      >
        <Stack gap={4}>
          <Card padding="none">
            <List>
              {presets.map((one) => (
                <ListItem key={one.name} title={one.name} to={`${PRESET}/${encodeURIComponent(one.name)}`} meta={[one.rules === 1 ? '1 rule' : `${one.rules} rules`, ...(one.default ? ['Default preset'] : [])]} />
              ))}
            </List>
          </Card>
          {presets.length > 1 && (
            <Field label="Show">
              <Select value={preset} options={[{ value: '', label: 'All rules' }, ...presets.map(({ name }) => ({ value: name, label: `Rules of ${name}` }))]} onChange={setPreset} />
            </Field>
          )}
        </Stack>
      </Section>
      {groups.map(({ category, own }) => (
        <Section key={category} title={<bdi>{categoryLabel(category)}</bdi>}>
          <Card padding="none">
            <List>
              {own.map((rule) => (
                <ListItem
                  key={rule.id}
                  title={rule.title}
                  to={`${RULES}/${encodeURIComponent(rule.id)}`}
                  meta={[rule.check_type === AI ? 'Checked by an AI' : 'Checked by the app', labelOf(SCOPE_OPTIONS, rule.scope), labelOf(LEVELS, rule.severity), ...(rule.presets?.length ? [`In ${rule.presets.join('; ')}`] : []), ...(tests?.[rule.id]?.lines ?? [])]}
                  badge={tests && <Badge tone={tests[rule.id]?.tone}>{tests[rule.id]?.badge ?? 'Not tested'}</Badge>}
                  actionsInline
                  actions={<Switch label={`Use rule: ${rule.title}`} checked={rule.enabled} busy={saving.includes(rule.id)} onChange={(enabled) => turn(rule, enabled)} />}
                />
              ))}
            </List>
          </Card>
        </Section>
      ))}
    </Stack>
  )
}

function RuleEditor({ id }) {
  const { rules, failed, load } = useRules({ examples: true })
  const isNew = id === 'new'
  const rule = isNew ? undefined : rules?.find((one) => one.id === id)
  if (rules !== null && (isNew || rule)) return <WritingRuleForm key={rule?.version} rule={rule} categories={categoriesOf(rules)} listPath={RULES} onReload={load} />
  return (
    <Page width="narrow">
      <PageHeader title={isNew ? 'New rule' : 'Edit rule'} back={{ to: RULES, label: 'Back to rules' }} />
      {rules === null ? <Loading failed={failed} load={load} /> : <Banner tone="warning">This rule does not exist any more.</Banner>}
    </Page>
  )
}

function PresetEditor({ preset }) {
  const { rules, presets, failed, load } = useRules()
  // The name as the account writes it: the address can differ by case.
  const found = preset === undefined ? undefined : presetNamed(presets, preset)?.name
  if (rules !== null && (preset === undefined || found)) return <WritingRulePreset key={found ?? ''} rules={rules} presets={presets} preset={found} listPath={RULES} onReload={load} />
  return (
    <Page width="narrow">
      <PageHeader title={preset === undefined ? 'New preset' : 'Edit preset'} back={{ to: RULES, label: 'Back to rules' }} />
      {rules === null ? <Loading failed={failed} load={load} /> : <Banner tone="warning">This preset does not exist any more.</Banner>}
    </Page>
  )
}
