import './Switch.css'

// An on and off switch that acts at once, a 44 px target. `label` is its accessible name; `onChange` gets the new boolean.
// `busy` ignores clicks while a change is saved, and keeps the keyboard focus, which `disabled` would lose.
export default function Switch({ checked, onChange, label, busy = false }) {
  return (
    <button type="button" role="switch" className="ui-switch" aria-checked={checked} aria-label={label} aria-disabled={busy || undefined} onClick={() => !busy && onChange(!checked)}>
      <span className="ui-switch__track">
        <span className="ui-switch__thumb" />
      </span>
    </button>
  )
}
