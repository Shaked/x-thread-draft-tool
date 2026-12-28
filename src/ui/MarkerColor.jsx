import { useState } from 'react'
import { activeColors, hueColor, hueOf, markerInk, nextColor, normalizeColor } from '../utils/markerColors'
import Button from './Button'
import Field from './Field'
import Input from './Input'
import './MarkerColor.css'

export function MarkerSample({ color, underline, children }) {
  return <mark className="marker-sample" dir="auto" {...markerInk(color, underline)}>{children}</mark>
}

export default function MarkerColor({ value, markers, editing, slot, sample, underline, onChange }) {
  const color = normalizeColor(value)
  const [offered, setOffered] = useState(() => [color])
  const [last, setLast] = useState(color)
  const used = activeColors(markers).filter(one => !(editing && editing === one.id) && !(slot && slot === one.slot))
  const labels = used.filter(one => one.color === color).map(one => one.label)
  const choose = next => {
    const valid = normalizeColor(next)
    if (valid) setLast(valid)
    onChange(next)
  }
  const another = () => {
    const next = nextColor(markers, [...offered, last])
    setOffered([...offered, next])
    choose(next)
  }
  return (
    <fieldset className="ui-marker-color">
      <legend>Marker colour</legend>
      <div className="ui-marker-color__inputs">
        <input type="color" aria-label="Custom colour" value={last} onChange={event => choose(event.target.value)} />
        <Field label="Hex colour">
          <Input dir="ltr" value={value} onChange={choose} maxLength={7} spellCheck={false} autoComplete="off" />
        </Field>
        <Button onClick={another}>Next unused</Button>
      </div>
      <label className="ui-marker-color__hue">
        Hue
        <input type="range" min="0" max="359" dir="ltr" value={hueOf(last)} onChange={event => choose(hueColor(Number(event.target.value)))} />
      </label>
      <div className="ui-marker-color__result">
        <MarkerSample color={last} underline={underline}>{sample.trim() || 'Your words'}</MarkerSample>
        <span role="status" dir="auto">{!color ? 'Enter six hex digits, such as #3478EF.' : labels.length ? 'Used by ' + labels.join(', ') : 'Unused colour'}</span>
      </div>
    </fieldset>
  )
}
