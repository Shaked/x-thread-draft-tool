import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { writingRulesApi } from '../utils/api'
import { categoriesOf, categoryLabel } from '../utils/writingRules/form'
import { inPreset, onlyInDefault, presetChanges, presetNameProblem, presetNamed, RULE_LIMITS } from '../utils/writingRules/format'
import { raiseKeptVersion } from '../utils/writingRules/unsaved'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import { useConfirm } from '../ui/Dialog'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Section from '../ui/Section'
import Stack from '../ui/Stack'
import { useToast } from '../ui/Toast'

const OF_DEFAULT = 'A draft with no other preset is checked with the ticked rules; a rule in no other preset stays ticked.'
const OF_OTHER = 'A draft with this preset is checked with the ticked rules; a rule only in the default preset moves here.'

/**
 * Makes a preset, or changes the one called `preset`: its name, and which rules are in it, all at once. `presets` is every preset of
 * the account, the default one first. `onReload` reads the rules again after a change made elsewhere.
 */
export default function WritingRulePreset({ rules, presets, preset, listPath, onReload }) {
  const toast = useToast()
  const ask = useConfirm()
  const navigate = useNavigate()
  const box = useRef(null)
  const main = presets[0].name
  const isDefault = preset !== undefined && presetNamed(presets, preset)?.default === true
  const [name, setName] = useState(preset ?? '')
  const [ticked, setTicked] = useState(() => (preset === undefined ? [] : rules.filter((rule) => inPreset(rule, preset, main)).map((rule) => rule.id)))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (error) box.current?.querySelector('[aria-invalid="true"]')?.focus()
  }, [error])

  const tick = (id, on) => setTicked((ids) => (on ? [...ids, id] : ids.filter((one) => one !== id)))
  const others = presets.map((one) => one.name).filter((one) => one.toLowerCase() !== preset?.toLowerCase())

  /** Sends a change, then goes back to the list with `done`. A refusal is said here, and the page stays. */
  const send = async (work, done, otherwise) => {
    setBusy(true)
    try {
      for (const one of await work()) raiseKeptVersion(one.id, one.version)
      toast({ message: done, tone: 'success' })
      navigate(listPath)
    } catch (failed) {
      setBusy(false)
      // A long save goes in several requests: the first ones can be saved when a later one is not.
      for (const one of failed.saved ?? []) raiseKeptVersion(one.id, one.version)
      if (failed.saved?.length > 0) {
        toast({ message: 'Only part of the preset was saved. Look at it again.', tone: 'danger' })
        onReload()
      } else if (failed.status === 412 || failed.status === 404) {
        toast({ message: 'Your rules changed elsewhere. Look at the preset again.', tone: 'danger' })
        onReload()
      } else if (failed.status >= 400 && failed.status < 500) toast({ message: failed.message, tone: 'danger' })
      else toast({ message: otherwise, tone: 'danger' })
    }
  }

  const save = async () => {
    if (busy) return
    const wanted = name.trim()
    const problem = presetNameProblem(wanted, others)
    setError(problem)
    if (problem) return
    // The rules are saved under the name the preset has now; the server gives it the new name after them, in the same save.
    const changes = presetChanges(rules, { name: preset ?? wanted, ids: ticked, main })
    const named = preset === undefined ? { save: [{ name: wanted }] } : wanted !== preset ? { save: [{ name: wanted, from: preset }] } : undefined
    if (changes.length === 0 && !named) return navigate(listPath)
    await send(() => writingRulesApi.saveAll(changes, named), 'Preset saved', 'Could not save the preset. Try again.')
  }

  const remove = async () => {
    if (busy || !(await ask({ title: 'Delete this preset?', body: 'Its rules stay. A rule in no other preset goes to the default preset.', confirmLabel: 'Delete preset', tone: 'danger' }))) return
    await send(() => writingRulesApi.saveAll([], { delete: [preset] }), 'Preset deleted', 'Could not delete the preset. Try again.')
  }

  const groups = categoriesOf(rules)
    .map((category) => ({ category, own: rules.filter((rule) => rule.category === category) }))
    .filter(({ own }) => own.length > 0)
  return (
    <Page width="narrow">
      <PageHeader
        title={preset === undefined ? 'New preset' : 'Edit preset'}
        back={{ to: listPath, label: 'Back to rules' }}
        actions={<Button variant="primary" icon="check" ariaLabel="Save preset" loading={busy} onClick={save}>Save preset</Button>}
      />
      <div ref={box}>
        <Stack gap={8}>
          <Field label="Name" help={isDefault ? 'The default preset: a draft uses it until you choose another.' : 'The kind of writing, such as X thread, Hebrew.'} error={error ?? undefined}>
            <Input value={name} maxLength={RULE_LIMITS.preset} onChange={setName} />
          </Field>
          <Section title="Rules" description={isDefault ? OF_DEFAULT : OF_OTHER}>
            <Stack gap={6}>
              {groups.map(({ category, own }) => (
                <Section key={category} headingLevel={3} title={<bdi>{categoryLabel(category)}</bdi>}>
                  <Stack gap={1}>
                    {own.map((rule) => (
                      <Checkbox key={rule.id} checked={ticked.includes(rule.id)} disabled={isDefault && onlyInDefault(rule, main)} onChange={(on) => tick(rule.id, on)}>
                        <bdi>{rule.title}</bdi>
                      </Checkbox>
                    ))}
                  </Stack>
                </Section>
              ))}
            </Stack>
          </Section>
          {preset !== undefined && !isDefault && (
            <Inline>
              <Button variant="danger-quiet" onClick={remove}>Delete preset</Button>
            </Inline>
          )}
        </Stack>
      </div>
    </Page>
  )
}
