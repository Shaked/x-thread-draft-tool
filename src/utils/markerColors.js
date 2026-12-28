import { MARKER_SEEDS, TEXT_KIND_IDS, markKindOf } from './markKinds'

const PRESETS = { ...MARKER_SEEDS, iris: '#904eea', coral: '#f05254' }
export const palette = Object.values(PRESETS)
const tokens = new Map(Object.entries(PRESETS).map(([name, seed]) => [seed, name]))
const lines = ['solid', 'wavy', 'dashed', 'dotted', 'double', 'solid', 'dashed', 'wavy']

export function normalizeColor(value) {
  const match = typeof value === 'string' && value.trim().match(/^#?([0-9a-f]{6})$/i)
  return match ? '#' + match[1].toLowerCase() : null
}

export function activeColors(markers) {
  const active = markers.filter(one => !one.removed)
  return [
    ...TEXT_KIND_IDS.filter(id => !active.some(one => one.slot === id)).map(id => ({ slot: id, label: markKindOf(id).label, color: MARKER_SEEDS[id] })),
    ...active.map(one => ({ id: one.id, slot: one.slot, label: one.label, color: normalizeColor(one.color) ?? MARKER_SEEDS[one.slot ?? 'custom'] }))
  ]
}

export function hueColor(hue) {
  const channel = (n) => {
    const k = (n + hue / 30) % 12
    const value = 0.5 - 0.34 * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * value).toString(16).padStart(2, '0')
  }
  return '#' + channel(0) + channel(8) + channel(4)
}

const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))

export function hueOf(color) {
  const [r, g, b] = rgb(color)
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  if (!delta) return 0
  const sector = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return (Math.round(sector * 60) + 360) % 360
}

const distance = (a, b) => 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2

function farthest(occupied, shades) {
  const used = Array.from(occupied, rgb)
  let best = -1
  let result
  for (const shade of shades) {
    if (occupied.has(shade)) continue
    const candidate = rgb(shade)
    const closest = Math.min(...used.map(other => distance(candidate, other)))
    if (closest > best) {
      best = closest
      result = shade
    }
  }
  return result
}

export function nextColor(markers, offered = []) {
  const occupied = new Set([...activeColors(markers).map(one => one.color), ...offered.map(normalizeColor).filter(Boolean)])
  const preset = palette.find(seed => !occupied.has(seed))
  if (preset) return preset
  const shade = farthest(occupied, Array.from({ length: 360 }, (_, hue) => hueColor(hue)))
  if (shade) return shade
  for (let i = 0; i <= occupied.size; i++) {
    const color = '#' + ((i * 2654435761) % 16777216).toString(16).padStart(6, '0')
    if (!occupied.has(color)) return color
  }
}

export function markerInk(seed, underline) {
  const color = normalizeColor(seed)
  if (!color) return {}
  const token = tokens.get(color)
  const pattern = lines.includes(underline) ? underline : lines[palette.indexOf(color)] ?? 'solid'
  return {
    'data-ink': pattern,
    ref: node => {
      if (!node) return
      node.style.setProperty('--marker-seed', color)
      node.style.setProperty('--marker-fill', token ? `var(--color-mark-${token})` : 'color-mix(in srgb, var(--marker-seed) 28%, var(--color-bg))')
      node.style.setProperty('--marker-line', token ? `var(--color-mark-${token}-line)` : 'color-mix(in srgb, var(--marker-seed) 44%, var(--color-text))')
      node.style.setProperty('--marker-pattern', pattern)
    }
  }
}
