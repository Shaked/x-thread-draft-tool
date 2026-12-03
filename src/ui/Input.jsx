import { useContext } from 'react'
import { FieldContext } from './Field'
import './Input.css'

// A text box. Inside a Field it takes the label's id and the help or error link; `dir="auto"` makes typed Hebrew run
// right to left. `onChange` gets the new text, not the event. `autoComplete`, `spellCheck` and `autoCapitalize` go to the
// input as given (a secret field turns them off).
export default function Input({ value, onChange, type = 'text', placeholder, maxLength, dir = 'auto', disabled = false, ariaLabel, autoFocus = false, autoComplete, spellCheck, autoCapitalize }) {
  const field = useContext(FieldContext)
  return (
    <input
      className="ui-input"
      id={field?.id}
      type={type}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      dir={dir}
      disabled={disabled}
      autoFocus={autoFocus}
      autoComplete={autoComplete}
      spellCheck={spellCheck}
      autoCapitalize={autoCapitalize}
      aria-label={ariaLabel}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
