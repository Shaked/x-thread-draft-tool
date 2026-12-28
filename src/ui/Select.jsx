import { useContext } from 'react'
import { FieldContext } from './Field'
import './Select.css'

export default function Select({ value, onChange, options, disabled = false, ariaLabel }) {
  const field = useContext(FieldContext)
  return (
    <select
      className="ui-select"
      id={field?.id}
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
