import { useContext } from 'react'
import { FieldContext } from './Field'
import './Textarea.css'

// A text box of several lines that grows with its text. It reads its Field as Input does; `onChange` gets the new text, not the event.
export default function Textarea({ value, onChange, maxLength, dir = 'auto', spellCheck, autoCapitalize }) {
  const field = useContext(FieldContext)
  return (
    <textarea
      className="ui-textarea"
      id={field?.id}
      rows={3}
      value={value}
      maxLength={maxLength}
      dir={dir}
      spellCheck={spellCheck}
      autoCapitalize={autoCapitalize}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
