import { describe, expect, it } from 'vitest'
import { imageSrcOf } from '../../src/utils/image-src.js'

const UID = '11111111-1111-4111-8111-111111111111'
const DRAFT = '22222222-2222-4222-8222-222222222222'

describe('imageSrcOf', () => {
  it('keeps an https, data image or blob address as it is, and shows a private image through the app', () => {
    for (const url of [
      'https://pbs.twimg.com/media/a.jpg?format=jpg&name=small',
      'data:image/png;base64,AAAA',
      'blob:https://app.example/1234',
      'http://127.0.0.1:8787/dev-blob/drafts/a.png',
      'http://localhost:8787/dev-blob/drafts/a.png'
    ]) {
      expect(imageSrcOf(url)).toBe(url)
    }
    expect(imageSrcOf(`https://store1.private.blob.vercel-storage.com/drafts/${UID}/${DRAFT}/a.png`)).toBe(`/api/images/${UID}/${DRAFT}/a.png`)
  })

  it('gives no picture for any other address', () => {
    for (const url of ['javascript:alert(1)', 'http://example.com/a.png', 'http://example.com/dev-blob/a.png', 'http://127.0.0.1.example.com/dev-blob/a.png', 'data:text/html,<b>x</b>', '/elsewhere.png', '', null, undefined, 42]) {
      expect(imageSrcOf(url)).toBeUndefined()
    }
  })

  it('percent-encodes quotes and angle brackets', () => {
    expect(imageSrcOf('https://example.com/a"b\'c<d>.png')).toBe('https://example.com/a%22b%27c%3Cd%3E.png')
  })
})
