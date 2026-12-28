import { useId, useLayoutEffect, useRef } from 'react'
import { kindClassOf } from '../utils/markKinds'
import { markerInk } from '../utils/markerColors'
import './SwatchPicker.css'

export default function SwatchPicker({ legend, value, options, onChange }) {
  const name = useId()
  const list = useRef(null)
  const index = options.findIndex(option => option.value === value)
  useLayoutEffect(() => {
    const row = list.current
    const selected = row.children[index]
    if (!selected) return
    const reveal = () => {
      const bounds = row.getBoundingClientRect()
      const sample = selected.getBoundingClientRect()
      const offset = Math.min(0, sample.left - bounds.left) || Math.max(0, sample.right - bounds.right)
      if (offset) row.scrollLeft += offset
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [index])
  return (
    <fieldset className="ui-swatch">
      <legend className="ui-swatch__legend">{legend}</legend>
      <div ref={list} className="ui-swatch__options">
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
