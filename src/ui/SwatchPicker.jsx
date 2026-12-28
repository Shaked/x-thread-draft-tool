import { useId } from 'react'
import { kindClassOf } from '../utils/markKinds'
import { markerInk } from '../utils/markerColors'
import './SwatchPicker.css'

export default function SwatchPicker({ legend, value, options, onChange }) {
  const name = useId()
  return (
    <fieldset className="ui-swatch">
      <legend className="ui-swatch__legend">{legend}</legend>
      <div className="ui-swatch__options">
        {options.map((option) => (
          <label key={option.value} className="ui-swatch__option" title={option.label}>
            <input
              type="radio"
              className="ui-swatch__input"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span {...markerInk(option.color, option.underline)} className={`ui-swatch__sample ui-swatch__sample--${kindClassOf(option.value)}`} aria-hidden="true">
              {option.sample ?? 'Aa'}
            </span>
            <span className="ui-swatch__label">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
