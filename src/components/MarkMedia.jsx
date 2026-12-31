import { lazy, Suspense, useRef, useState } from 'react'
import ImageThumbs from './ImageThumbs'
import ImageUpload from './ImageUpload'
import MarkerPanel, { QuickMarker } from './MarkerPanel'
import usePostImages from './usePostImages'
import { MarkerSample } from '../ui/MarkerColor'
import Button from '../ui/Button'
import Icon from '../ui/Icon'
import IconButton from '../ui/IconButton'
import Input from '../ui/Input'
import LoadBoundary from '../ui/LoadBoundary'
import Stack from '../ui/Stack'
import { imageUrlOf } from '../utils/clipboard'
import { imageSrcOf } from '../utils/image-src'
import { useKinds } from '../utils/customKinds'
import { replaceImage } from '../utils/imageFiles'
import { useMarksContext } from '../utils/marksContext'
import './ImageCarousel.css'
import './MarkMedia.css'

const TweetEmbed = lazy(() => import('./TweetEmbed'))

const actions = [
  ['add_image', 'Image', 'image', 'Add an image'],
  ['add_gif', 'GIF', 'gif', 'Add a GIF'],
  ['add_embed', 'Embed', 'link', 'Embed a post'],
  ['find_mine', 'My posts', 'search', 'My posts · Find in my X posts'],
  ['diagram', 'Diagram', 'diagram', 'Make a diagram']
]

function MediaMarker({ name, place, note = '', onApplied }) {
  const { createNow } = useMarksContext()
  const [request, setRequest] = useState(null)
  const cancel = () => setRequest(null)
  const apply = async marker => {
    const { post_id, target, quote } = place
    const spec = { post_id, target, kind: marker.kind ?? marker.id, request_id: request }
    if (target !== 'post') spec[target] = quote
    if (note.trim() !== marker.ask) spec.note = note.trim()
    const result = await createNow(spec, { inline: true })
    if (!result.ok) throw new Error(result.message ?? 'Marker saved. Try applying it again.')
    cancel()
    onApplied?.()
  }
  return (
    <>
      <Button size="sm" icon="plus" ariaLabel={`New marker for ${name}`} onClick={() => setRequest(crypto.randomUUID())}>{note.trim() ? 'Save as marker' : 'New marker'}</Button>
      {request && (
        <MarkerPanel title={`New marker for ${name}`} onClose={cancel}>
          <QuickMarker target={place.target} note={note} onApply={apply} onCancel={cancel} />
        </MarkerPanel>
      )}
    </>
  )
}

function Comment({ name, place, canAdd, onFinish }) {
  const [note, setNote] = useState('')
  const finish = () => onFinish(note.trim())
  return (
    <form
      className="mark-media__comment"
      onSubmit={(event) => { event.preventDefault(); finish() }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && !event.relatedTarget?.closest?.('.marker-panel') && !event.target.closest('.marker-panel')) finish() }}
      onKeyDown={(event) => { if (event.key === 'Escape') onFinish('') }}
    >
      <Input autoFocus ariaLabel={`Note on ${name}`} placeholder="Write a note…" value={note} onChange={setNote} maxLength={1000} />
      {canAdd && <MediaMarker name={name} place={place} note={note} onApplied={() => onFinish('')} />}
      <IconButton icon="check" label="Finish note" onClick={finish} />
    </form>
  )
}

function Action({ icon, label, name, count, onClick, repeat = false, danger = false }) {
  const active = count > 0
  const description = repeat && active && icon === 'image' ? `Add another image · ${name} · ${count} requested` : name
  return (
    <button
      type="button"
      className={`mark-media__action${danger ? ' mark-media__action--danger' : ''}`}
      aria-pressed={repeat ? undefined : active}
      aria-label={description}
      title={description}
      data-active={active}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span dir="auto">{label}</span>
      {active && <span className="mark-media__check" aria-hidden="true">{count > 1 ? count : <Icon name="check" />}</span>}
    </button>
  )
}

function Actions({ place, name }) {
  const { marks, media, markerMode } = useMarksContext()
  const canAdd = markerMode?.catalog?.ready
  const [writing, setWriting] = useState(false)
  const custom = useKinds().kindsFor(place.target).filter((kind) => kind.custom)
  const here = marks.filter((mark) => mark.post_id === place.post_id && mark.target === place.target && mark.quote === place.quote && mark.status === 'ok')
  const matching = (kind) => here.filter((mark) => mark.kind === kind)
  const count = (kind) => matching(kind).length
  const choose = (kind) => {
    const previous = matching(kind).at(-1)
    if (previous && kind !== 'add_image') media.clear(previous, kind === 'remove' ? 'cleanup' : undefined) // The button says Undo for a removal.
    else media.add(place, kind)
  }
  const comment = <Comment name={name} place={place} canAdd={canAdd} onFinish={(note) => { setWriting(false); if (note) media.add(place, 'note', note) }} />
  const note = <Action label="Note" icon="compose" name={`Note on ${name}`} count={count('note')} onClick={() => setWriting(true)} repeat />
  const removal = count('remove') > 0
  return (
    <Stack gap={2}>
      {place.target === 'post' ? (
        <>
          <div className="mark-media__title">
            {writing ? comment : (
              <>
                <strong>Ask AI</strong>
                <span>Pick any · Notes optional</span>
                {note}
              </>
            )}
          </div>
          <div className="mark-media__choices" role="group" aria-label={`Ask AI about ${name}`}>
            {actions.map(([kind, label, icon, full]) => (
              <Action key={kind} label={label} icon={icon} name={`${full} on ${name}`} count={count(kind)} onClick={() => choose(kind)} repeat={kind === 'add_image'} />
            ))}
          </div>
        </>
      ) : writing ? comment : (
        <div className="mark-media__actions" role="group" aria-label={`Mark ${name}`}>
          {note}
          {place.target === 'image' && (
            <Action icon="diagram" label="Redraw" name={`Redraw ${name} as a diagram`} count={count('diagram')} onClick={() => choose('diagram')} />
          )}
          <Action icon={removal ? 'back' : 'trash'} danger label={removal ? 'Undo' : 'Remove'} name={removal ? `Undo removal of ${name}` : `Remove it · ${name}`} count={count('remove')} onClick={() => choose('remove')} />
        </div>
      )}
      {(canAdd || custom.length > 0) && (
        <div className="mark-media__markers">
          {canAdd && !writing && <MediaMarker name={name} place={place} />}
          {custom.map(kind => (
            <Action key={kind.id} icon="marker" label={<MarkerSample color={kind.color}>{kind.label}</MarkerSample>} name={`${kind.label} on ${name}`} count={count(kind.id)} onClick={() => choose(kind.id)} />
          ))}
        </div>
      )}
    </Stack>
  )
}

function Images({ images, postId, number, own, children }) {
  const { marks } = useMarksContext()
  const [selected, setSelected] = useState(null)
  const url = images.includes(selected) ? selected : images[0]
  const index = images.indexOf(url)
  const name = `image ${index + 1} of post ${number}`
  const marked = (image) => marks.filter((mark) => mark.post_id === postId && mark.target === 'image' && mark.quote === image && mark.status === 'ok').length
  return (
    <Stack gap={2}>
      <div className="mark-media__frame">
        <img className="mark-media__preview" src={imageSrcOf(url)} alt={`Image ${index + 1} of post ${number}`} loading="lazy" decoding="async" />
        {own && (
          <div className="image-carousel-remove">
            <IconButton icon="image" label={`Replace ${name} with my file`} onClick={() => own.replace({ url, index })} />
            <IconButton icon="trash" variant="danger" label={`Take ${name} out now`} onClick={() => own.remove({ url, index })} />
          </div>
        )}
      </div>
      {(own || images.length > 1) && (
        <ImageThumbs
          images={images}
          selected={index}
          onSelect={(at) => setSelected(images[at])}
          label={`Images of post ${number}`}
          nameOf={(at) => `View image ${at + 1} of post ${number}${marked(images[at]) ? ` · ${marked(images[at])} marked` : ''}`}
          countOf={(at) => marked(images[at])}
          onAdd={own?.pick}
          addLabel={`Add more of my images to post ${number}`}
        />
      )}
      {children}
      <Actions key={url} place={{ post_id: postId, target: 'image', quote: url }} name={name} />
    </Stack>
  )
}

const urlsOf = (post) => (post.images ?? []).map(imageUrlOf).filter((url) => typeof url === 'string' && url !== '')

/** The writer's own files in Mark mode: they go on the post at once and make no AI request. */
function OwnImages({ post, number, onPostChange }) {
  const upload = useRef(null)
  const images = urlsOf(post)
  const files = usePostImages(upload, (update) => onPostChange(post.id, update), false, images.length)
  const own = {
    pick: () => upload.current?.triggerFileSelect(),
    replace: (target) => upload.current?.replace(target),
    remove: (target) => onPostChange(post.id, (latest) => ({ images: replaceImage(latest.images, target, null).filter(Boolean) }))
  }
  const picker = <ImageUpload ref={upload} images={images} postId={post.id} onAdd={files.add} onReplace={files.replace} dragging={files.dragging} />
  return (
    <div className="mark-media__own" {...files.events}>
      {images.length > 0
        ? <Images images={images} postId={post.id} number={number} own={own}>{picker}</Images>
        : <><Button icon="image" fullWidth ariaLabel={`Add my image or GIF to post ${number}`} onClick={own.pick}>Add my image or GIF</Button>{picker}</>}
    </div>
  )
}

export default function MarkMedia({ post, index, onPostChange }) {
  const images = urlsOf(post)
  const embed = typeof post.embeddedTweet === 'string' && post.embeddedTweet !== '' ? post.embeddedTweet : null
  const number = index + 1
  return (
    <Stack gap={3}>
      {onPostChange
        ? <OwnImages post={post} number={number} onPostChange={onPostChange} />
        : images.length > 0 && <Images images={images} postId={post.id} number={number} />}
      {embed && (
        <Stack gap={2}>
          <LoadBoundary>
            <Suspense fallback={<p className="mark-media__muted">Loading post…</p>}>
              <TweetEmbed key={embed} url={embed} />
            </Suspense>
          </LoadBoundary>
          <p className="mark-media__muted" dir="ltr">{embed}</p>
          <Actions key={embed} place={{ post_id: post.id, target: 'embed', quote: embed }} name={`embedded post of post ${number}`} />
        </Stack>
      )}
      <Actions place={{ post_id: post.id, target: 'post', quote: '' }} name={`post ${number}`} />
    </Stack>
  )
}
