import './Checkbox.css'

export default function Checkbox({ checked, onChange, disabled = false, ariaLabel, children }) {
  return (
    <label className="ui-checkbox">
      <input
        type="checkbox"
        className="ui-checkbox__input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ui-checkbox__label">{children}</span>
    </label>
  )
}
