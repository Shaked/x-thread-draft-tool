import { useContext } from 'react'
import { CopiedStatus } from '../ui/CopyButton'
import IconButton from '../ui/IconButton'
import Menu from '../ui/Menu'
import { LockedDraftContext } from '../utils/lockedDrafts.js'
import { copyImage, copyPost, copyPostText, copyText, imageUrlOf } from '../utils/clipboard.js'
import { useCopied } from '../utils/useCopied.js'

// The Copy button in a post's header. A post with one part (only text, say) is copied at once. A post with more opens a menu
// next to the button: the whole post, or one part (#679). The menu stays open after a copy, so the next part is one tap away.
// It also works in read-only views, so it never checks for them.
export default function PostCopyMenu({ post, index }) {
  const [copied, run] = useCopied()
  // A locked draft's images are sealed files (#398): the menu copies text and link only; the picture's Download gives the file.
  const sealedImages = useContext(LockedDraftContext)
  const text = post?.text || ''
  const link = post?.embeddedTweet || ''
  const images = sealedImages ? [] : (post?.images || []).slice(0, 4)
  const parts = [
    text && { name: 'text', copy: () => copyPostText(post) },
    link && { name: 'link', copy: () => copyText(link) },
    ...images.map((img, i) => ({ name: `image ${i + 1}`, copy: () => copyImage(imageUrlOf(img)) }))
  ].filter(Boolean)
  const label = `Copy post ${index + 1}`
  const all = { label: 'Copy all', name: 'post', copy: () => copyPost({ ...post, images }) }
  const items = [all, ...parts].map(({ name, label: itemLabel = `Copy ${name}`, copy }) => ({
    label: copied === name ? `Copied ${name}` : itemLabel,
    icon: copied === name ? 'check' : undefined,
    keepOpen: true,
    onSelect: () => run(name, copy)
  }))
  return (
    <>
      {parts.length > 1 ? (
        <Menu anchored trigger={{ iconOnly: true, icon: 'copy', label }} items={items} />
      ) : (
        <IconButton icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : label} disabled={parts.length === 0} onClick={() => run(parts[0].name, parts[0].copy)} />
      )}
      <CopiedStatus>{copied ? `Copied ${copied}` : ''}</CopiedStatus>
    </>
  )
}
