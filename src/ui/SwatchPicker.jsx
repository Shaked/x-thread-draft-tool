import { useId } from 'react'
import { kindClassOf } from '../utils/markKinds'
import './SwatchPicker.css'

// A radio group of colour swatches (the mark kinds). Native radios share one name, so the arrow keys move between them, as in SegmentedControl.
// `options`: [{ value, label, sample? }]; `value` is a mark kind id (src/utils/markKinds.js), which picks the colour and the underline of the
// sample (every marker of the account, `custom:<id>`, has the one `custom` colour). `sample` is the text of the cell, "Aa" by default. Options
// that do not fit scroll sideways.
// The legend is for screen readers. Each radio is named by its label. A swatch is a 44 px cell holding "Aa" drawn as marked text, so the
// underline style tells the kinds apart as well as the colour (WCAG 1.4.1).
export default function SwatchPicker({ legend, value, options, onChange }) {
  const name = useId()
  return (
    <fieldset className="ui-swatch">
      <legend className="ui-swatch__legend">{legend}</legend>
      <div className="ui-swatch__options">
        {options.map((option) => (
          <label key={option.value} className="ui-swatch__option">
            <input
              type="radio"
              className="ui-swatch__input"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className={`ui-swatch__sample ui-swatch__sample--${kindClassOf(option.value)}`} aria-hidden="true">
              {option.sample ?? 'Aa'}
            </span>
            <span className="ui-swatch__label">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
