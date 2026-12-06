// The prompt of every case: the style guide as context, then the task. STYLE_GUIDE picks another guide file
// (the old guide, for the "before" run); the default is the guide on this branch.
import { readFileSync } from 'node:fs'

export const guidePath = () => process.env.STYLE_GUIDE || '.claude/skills/ui-design.md'

export default function stylePrompt({ vars }) {
  const guide = readFileSync(guidePath(), 'utf8')
  // promptfoo renders the returned text as a template; the guide holds `{{`, so the whole prompt is marked raw.
  const text = [
    'You are an agent working on the web app "X Thread Draft Tool" (React; shared components in src/ui).',
    'Below is the project style guide. Follow it exactly. Where it does not decide something, make the most usual choice.',
    '',
    '<guide>',
    guide,
    '</guide>',
    '',
    `Task: ${vars.task}`,
    '',
    `Answer format: ${vars.format}`,
    'No explanation outside that format.'
  ].join('\n')
  return `{% raw %}${text}{% endraw %}`
}
