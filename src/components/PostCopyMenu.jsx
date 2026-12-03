import { useContext } from 'react'
import Menu from '../ui/Menu'
import { LockedDraftContext } from '../utils/lockedDrafts.js'
import { copyImage, copyPost, copyPostText, copyText } from '../utils/clipboard.js'
import { useCopyToast } from '../utils/useCopied.js'

const imageUrlOf = (img) => (typeof img === 'string' ? img : img?.url)

// The Copy menu in a post's header: the whole post, or one part. An item shows only when the post has that part (#679).
// It also works in read-only views, so it never checks for them.
export default function PostCopyMenu({ post: given, index }) {
  const run = useCopyToast()
  // A locked draft's images are sealed files (#398): the menu copies text and link only; the picture's Download gives the file.
  const sealedImages = useContext(LockedDraftContext)
  const post = sealedImages ? { ...given, images: [] } : given
  const text = post?.text || ''
  const link = post?.embeddedTweet || ''
  const images = (post?.images || []).slice(0, 4)
  const items = []
  if (text || link || images.length) items.push({ label: 'Copy all', onSelect: () => run(() => copyPost(post), 'Copied post') })
  if (text) items.push({ label: 'Copy text', onSelect: () => run(() => copyPostText(post), 'Copied text') })
  if (link) items.push({ label: 'Copy link', onSelect: () => run(() => copyText(link), 'Copied link') })
  images.forEach((img, i) => items.push({ label: `Copy image ${i + 1}`, onSelect: () => run(() => copyImage(imageUrlOf(img)), `Copied image ${i + 1}`) }))
  return (
    <Menu
      trigger={{ iconOnly: true, icon: 'copy', label: `Copy post ${index + 1}`, disabled: items.length === 0 }}
      items={items}
    />
  )
}
