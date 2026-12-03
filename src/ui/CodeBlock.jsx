import CopyButton from './CopyButton'
import './CodeBlock.css'

// A value the user reads or copies (a token, a command, an address). Long values break anywhere.
export default function CodeBlock({ code, copyLabel, onCopyFail }) {
  return (
    <div className="ui-codeblock">
      <code className="ui-codeblock__code" dir="ltr">{code}</code>
      {copyLabel && <CopyButton text={code} label={copyLabel} onFail={onCopyFail} />}
    </div>
  )
}
