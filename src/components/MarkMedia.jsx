import { lazy, Suspense } from 'react'
import Button from '../ui/Button'
import Inline from '../ui/Inline'
import LoadBoundary from '../ui/LoadBoundary'
import Stack from '../ui/Stack'
import { imageUrlOf } from '../utils/clipboard'
import { displayImageUrl } from '../utils/image-src'
import { kindsFor } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import { useMarksContext } from '../utils/marksContext'
import './MarkMedia.css'

const TweetEmbed = lazy(() => import('./TweetEmbed'))

// The kind a new mark starts with: a note on an image or the embedded post (the least it can ask), an image for a request.
const FIRST_KIND = { image: 'note', embed: 'note', post: 'add_image' }

export const firstKindFor = (target) => FIRST_KIND[target] ?? kindsFor(target)[0]?.id

// The open marks on one image or on the embedded post of a post, as the server's `quote` holds the image's address or the embed's link.
const marksOn = (marks, postId, target, quote) => marks.filter((mark) => mark.post_id === postId && mark.target === target && mark.quote === quote && mark.status === 'ok')

// One image as a button: a tap opens its mark (the newest one) or a new one. The kind's short label shows on a marked image.
function ImageButton({ url, number, postNumber, marks, onOpen }) {
  const { kindOf } = useKinds()
  const latest = marks.at(-1)
  const label = latest ? `Image ${number} of post ${postNumber}, marked: ${kindOf(latest.kind)?.label ?? latest.kind}` : `Mark image ${number} of post ${postNumber}`
  return (
    <button type="button" className={`mark-media__image${latest ? ' mark-media__image--marked' : ''}`} aria-haspopup="dialog" aria-label={label} onClick={() => onOpen(latest)}>
      <img className="mark-media__picture" src={displayImageUrl(url)} alt="" loading="lazy" decoding="async" />
      {latest && (
        <span className="mark-media__tag" aria-hidden="true">
          {kindOf(latest.kind)?.short ?? latest.kind}
        </span>
      )}
    </button>
  )
}

/**
 * The images, the embedded post and the request button of one post in mark mode (docs/plans/mark-media.md 3.1), under its text. Each image
 * is a button that marks it (a note, remove it, or make it a diagram); "Mark embedded post" marks the embedded post (a note, or remove it);
 * "Add request" asks the AI for what the post lacks (an image, an embedded post, one of the owner's X posts, a diagram). A tap on a marked image
 * opens its mark. Every mark shows in the post's marks list, which opens it too. `index` is the post's place in the thread (from 0).
 */
export default function MarkMedia({ post, index }) {
  const store = useMarksContext()
  const images = (post.images ?? []).map(imageUrlOf).filter((url) => typeof url === 'string' && url !== '')
  const embed = typeof post.embeddedTweet === 'string' && post.embeddedTweet !== '' ? post.embeddedTweet : null
  const number = index + 1
  const open = (existing, fresh) => (existing ? store.openMark(existing.id) : store.openNew({ post_id: post.id, kind: firstKindFor(fresh.target), note: '', options: null, ...fresh }))
  const embedMarks = embed ? marksOn(store.marks, post.id, 'embed', embed) : []

  return (
    <Stack gap={2}>
      {images.length > 0 && (
        <ul className="mark-media__images" aria-label={`Images of post ${number}`}>
          {images.map((url, at) => (
            <li key={`${at}-${url}`}>
              <ImageButton url={url} number={at + 1} postNumber={number} marks={marksOn(store.marks, post.id, 'image', url)} onOpen={(mark) => open(mark, { target: 'image', image: url, quote: url })} />
            </li>
          ))}
        </ul>
      )}
      {embed && (
        <div className="mark-media__embed">
          <LoadBoundary>
            <Suspense fallback={<p className="mark-media__loading">Loading post…</p>}>
              <TweetEmbed url={embed} />
            </Suspense>
          </LoadBoundary>
        </div>
      )}
      <Inline gap={2}>
        {embed && (
          <Button size="sm" icon="link" haspopup="dialog" ariaLabel={`Mark embedded post of post ${number}`} onClick={() => open(embedMarks.at(-1), { target: 'embed', quote: embed })}>
            Mark embedded post
          </Button>
        )}
        <Button size="sm" icon="plus" haspopup="dialog" ariaLabel={`Add request to post ${number}`} onClick={() => open(null, { target: 'post', quote: '' })}>
          Add request
        </Button>
      </Inline>
    </Stack>
  )
}
