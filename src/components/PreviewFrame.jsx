import Badge from '../ui/Badge'
import BrandLink from '../ui/BrandLink'
import { getTheme } from '../utils/theme'
import tokens from '../styles/tokens.css?inline'
import reading from './SharedReading.css?inline'
import './PreviewFrame.css'

function readingDocument(html) {
  if (!html.includes('<main class="x-thread">')) return html
  const body = '<div class="x-post-body">'
  const total = html.split(body).length - 1
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] || 'Thread'
  let index = 0
  return html
    .replace('<html lang="en">', `<html lang="en" data-theme="${getTheme()}">`)
    .replace('</head>', () => `<style>${tokens}${reading}</style></head>`)
    .replace('<h1 class="x-header-title">Post</h1>', () =>
      `<p>Shared preview · ${total} ${total === 1 ? 'post' : 'posts'}</p><h1 class="x-header-title" dir="auto">${title}</h1>`)
    .replaceAll(body, () => `${body}<bdi class="reading-position" dir="ltr">${++index} / ${total}</bdi>`)
    .replaceAll(/<div class="x-text" dir="(?:rtl|ltr)">/g, '<div class="x-text" dir="auto">')
}

export default function PreviewFrame({ html }) {
  return (
    <>
      <header className="preview-frame__brand">
        <BrandLink />
        <Badge>Read only</Badge>
      </header>
      <iframe
        title="Thread preview"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={readingDocument(html)}
        className="preview-frame"
      />
    </>
  )
}
