import Button from '../ui/Button'
import { useConfirm } from '../ui/Dialog'
import Select from '../ui/Select'
import { useMarksContext } from '../utils/marksContext'
import './MarkGo.css'

export default function MarkGo({ draftId, active }) {
  const { go } = useMarksContext()
  return active && go?.enabled ? <GoControls draftId={draftId} go={go} /> : null
}

function GoControls({ draftId, go }) {
  const ask = useConfirm()
  const uncertain = go.delivery?.status === 'unknown'
  const resend = async () => {
    const current = await go.checkStatus()
    if (current?.status !== 'unknown') return
    if (await ask({ title: 'Send again?', body: 'The bot may already have received this request.', confirmLabel: 'Send again', tone: 'primary' })) {
      await go.send(current.id)
    }
  }
  return (
    <div className="mark-go">
      <div className="mark-go__controls">
        {go.hooks?.length === 0 ? (
          <Button variant="ghost" size="sm" to={`/settings/bot-hooks?return=${encodeURIComponent(`/draft/${draftId}`)}`}>Set up a bot</Button>
        ) : (
          <>
            <Select ariaLabel="Bot for this send" value={go.hook?.id ?? ''} onChange={go.pick} disabled={go.busy || !go.hooks}
              options={[{ value: '', label: go.hooks ? 'Choose a bot' : 'Loading bots…' }, ...(go.hooks ?? []).map(hook => ({ value: hook.id, label: hook.label }))]} />
            <span className="mark-go__count">{go.count} selected</span>
            <Button variant="primary" size="sm" icon="next" mirror disabled={!go.working && (!go.canSend || uncertain)} loading={go.working} onClick={() => go.send()}>Go</Button>
          </>
        )}
      </div>
      <div className="mark-go__feedback">
        <span className="mark-go__status" role="status" title={go.status} dir="auto">{go.status}</span>
        {(go.pending || uncertain) && <Button size="sm" variant="ghost" disabled={go.working} onClick={go.checkStatus}>Check status</Button>}
        {uncertain && <Button size="sm" variant="ghost" disabled={!go.canSend} onClick={resend}>Resend</Button>}
      </div>
    </div>
  )
}
