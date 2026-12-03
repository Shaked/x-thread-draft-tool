import { exportAsNumberedText, exportAsPlainText } from '../utils/exportFormats.js'
import { inlinePrivateImages } from '../utils/image-src.js'
import { copyDraft, copyText, draftClipboardParts, draftImageAddresses, draftLinks } from '../utils/clipboard.js'
import Menu from '../ui/Menu'
import { useToast } from '../ui/Toast'
import { useViewAsReason } from '../utils/viewAs'

/** Export: a menu of copy and download actions for the whole thread. */
export default function ExportOptions({ draft }) {
  const posts = draft?.posts || []
  const toast = useToast()
  const reason = useViewAsReason()

  const exportAsJSON = () => {
    const dataStr = JSON.stringify({
      title: draft.title,
      posts: posts,
      exportedAt: new Date().toISOString()
    }, null, 2)

    const dataBlob = new Blob([dataStr], { type: 'application/json' })
    const url = URL.createObjectURL(dataBlob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${draft.title || 'thread'}-${Date.now()}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const exportAsMarkdown = async () => {
    const totalPosts = posts.length
    let markdown = `# ${draft.title || 'Thread'}\n\n`

    // Private images are written as embedded bytes (#387), so the file shows them without the app. A locked draft's images
    // are sealed files (#398): their bytes would not open, so they keep their address.
    ;(draft.locked ? posts : await inlinePrivateImages(posts)).forEach((post, index) => {
      markdown += `## ${index + 1}/${totalPosts}\n\n`
      markdown += `${post.text}\n\n`

      if (post.images && post.images.length > 0) {
        post.images.forEach((img, imgIndex) => {
          const imageUrl = typeof img === 'string' ? img : img.url
          const sourceUrl = typeof img === 'object' ? img.sourceUrl : null
          markdown += `![Image ${imgIndex + 1}](${imageUrl})\n`
          if (sourceUrl) {
            markdown += `<!-- Source: ${sourceUrl} -->\n`
          }
        })
        markdown += '\n'
      }

      if (post.embeddedTweet) {
        markdown += `> Embedded Tweet: ${post.embeddedTweet}\n\n`
      }
    })

    markdown += `---\n\n*Exported on ${new Date().toLocaleString()}*`

    const dataBlob = new Blob([markdown], { type: 'text/markdown' })
    const url = URL.createObjectURL(dataBlob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${draft.title || 'thread'}-${Date.now()}.md`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  // Copy the text, show a toast. copy() runs at once with no await before it, so Safari accepts the write.
  const copyWithToast = async (copy, message) => {
    try {
      const result = await copy()
      toast({ message: message(result), tone: 'success' })
    } catch (error) {
      console.error('Copy failed:', error)
      toast({ message: 'Failed to copy to clipboard', tone: 'danger' })
    }
  }

  const copyLines = (lines, { done, empty }) => {
    if (lines.length === 0) return toast({ message: empty, tone: 'neutral' })
    return copyWithToast(() => copyText(lines.join('\n')), () => done(lines.length))
  }

  // A locked draft's images are sealed files (#398): Copy all posts leaves them out, as the post's Copy menu does.
  const copyAllPosts = () => {
    const copied = draft.locked ? posts.map((post) => ({ ...post, images: [] })) : posts
    if (draftClipboardParts(copied).count === 0) return toast({ message: 'No posts have text, links or images to copy', tone: 'neutral' })
    return copyWithToast(() => copyDraft(copied), (count) => `Copied ${count} ${count === 1 ? 'post' : 'posts'}`)
  }

  const copyToClipboard = (includeNumbers = false) => {
    const text = includeNumbers ? exportAsNumberedText(posts) : exportAsPlainText(posts)
    return copyWithToast(() => copyText(text), () => (includeNumbers ? 'Thread copied with numbers!' : 'Thread copied!'))
  }

  const ACTIONS = [
    ['Copy all posts', copyAllPosts],
    ['Copy all text', () => copyToClipboard(false)],
    ['Copy with numbers', () => copyToClipboard(true)],
    ['Copy all links', () => copyLines(draftLinks(posts), { done: (n) => `Copied ${n} ${n === 1 ? 'link' : 'links'}`, empty: 'No links in this thread' })],
    ['Copy all image addresses', () => copyLines(draftImageAddresses(posts), { done: (n) => `Copied ${n} image ${n === 1 ? 'address' : 'addresses'}`, empty: 'No images in this thread' })],
    ['Download Markdown', exportAsMarkdown],
    ['Download JSON', exportAsJSON]
  ]

  return (
    <Menu
      trigger={{ label: 'Export', icon: 'export', variant: 'secondary', disabled: posts.length === 0, disabledReason: reason, title: 'Copy or download the whole thread' }}
      items={ACTIONS.map(([label, run]) => ({ label, onSelect: run }))}
    />
  )
}
