import './Checkbox.css'

// One tick box with its label, a 44 px target. `onChange` gets the new boolean, not the event.
export default function Checkbox({ checked, onChange, disabled = false, children }) {
  return (
    <label className="ui-checkbox">
      <input
        type="checkbox"
        className="ui-checkbox__input"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ui-checkbox__label">{children}</span>
    </label>
  )
}
