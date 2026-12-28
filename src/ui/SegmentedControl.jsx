import { useId } from 'react'
import './SegmentedControl.css'

export default function SegmentedControl({ legend, value, options, onChange, orientation = 'row', help, disabled = false }) {
  const name = useId()
  const helpId = useId()
  return (
    <fieldset disabled={disabled} className={`ui-segmented ui-segmented--${orientation}`} aria-describedby={help ? helpId : undefined}>
      <legend className="ui-segmented__legend">{legend}</legend>
      <div className="ui-segmented__options">
        {options.map((option) => {
          const active = value === option.value
          return (
            <label key={option.value} className={`ui-segmented__option${active ? ' ui-segmented__option--active' : ''}`}>
              <input
                type="radio"
                className="ui-segmented__input"
                name={name}
                value={option.value}
                checked={active}
                onChange={() => onChange(option.value)}
              />
              <span>{option.label}</span>
            </label>
          )
        })}
      </div>
      {help && (
        <p id={helpId} className="ui-segmented__help">
          {help}
        </p>
      )}
    </fieldset>
  )
}
