import { afterEach, describe, expect, it, vi } from 'vitest'
import { planOf, replaceImage } from '../../src/utils/imageFiles.js'
import { compressImage } from '../../src/utils/compressImage.js'

const file = (name, type = 'image/png') => new File(['x'], name, { type })
const names = (plan) => plan.kept.map((one) => one.name)
const ROOM = 'This post has room for 1 more image. You chose 2.'
const GIF = 'X shows a GIF only when it is alone in a post, with no other image.'

afterEach(() => vi.restoreAllMocks())

describe('files chosen for a post', () => {
  it('keeps the order and asks nothing when all fit', () => {
    expect(planOf(['a.png'], [file('1'), file('2'), file('3')])).toMatchObject({ notes: [] })
    expect(names(planOf(['a.png'], [file('1'), file('2'), file('3')]))).toEqual(['1', '2', '3'])
  })

  it('says how many fit before one is dropped, and counts uploads that still run', () => {
    const plan = planOf(['a.png', { url: 'b.png' }], [file('1'), file('2')], { sending: 1 })
    expect(names(plan)).toEqual(['1'])
    expect(plan.notes).toEqual([ROOM])
    expect(planOf(['a', 'b', 'c', 'd'], [file('1')])).toEqual({ kept: [], notes: ['This post already has 4 images, the most X allows.'] })
  })

  it('names the GIF rule of X for a GIF next to another image, in either order', () => {
    const gif = file('1.gif', 'image/gif')
    expect(planOf([], [gif]).notes).toEqual([])
    expect(planOf([], [gif, file('2')]).notes).toEqual([GIF])
    expect(planOf(['a.png'], [gif]).notes).toEqual([GIF])
    expect(planOf(['https://x.test/a-1b.gif?v=1'], [file('2')]).notes).toEqual([GIF])
    expect(planOf(['/f/1.sealed'], [file('2')], { gifs: ['/f/1.sealed'] }).notes).toEqual([GIF])
    expect(planOf(['a.gif'], [file('2')], { replace: { url: 'a.gif', index: 0 } })).toMatchObject({ notes: [] })
    expect(planOf(['a', 'b', 'c', 'd'], [file('2')], { replace: { url: 'a', index: 0 } }).notes).toEqual([])
  })

  it('asks for room when the image to replace has left a full post', () => {
    expect(planOf(['b', 'c', 'd', 'e'], [file('1')], { replace: { url: 'a', index: 0 } })).toEqual({ kept: [], notes: ['This post already has 4 images, the most X allows.'] })
  })

  it('replaces the chosen one of two equal images, and finds an image that moved', () => {
    expect(replaceImage(['a', 'a', 'b'], { url: 'a', index: 1 }, 'n')).toEqual(['a', 'n', 'b'])
    expect(replaceImage(['b', { url: 'a' }], { url: 'a', index: 0 }, 'n')).toEqual(['b', 'n'])
    expect(replaceImage(['b'], { url: 'a', index: 0 }, 'n')).toEqual(['b', 'n'])
  })

  it('sends a GIF as it is, because a canvas keeps only one frame', async () => {
    const gif = file('1.gif', 'image/gif')
    await expect(compressImage(gif)).resolves.toBe(gif)
  })
})
