/**
 * @file common/framework/color-utils.ts
 * @author Codex
 * @brief Shared RGB color conversion for custom card controls
 * @date 2026-07-16
 */

interface RgbColor {
  [channel: string]: number
  r: number
  g: number
  b: number
}

export function hexToRgb(hex: string): RgbColor {
  const match = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/i.exec(hex)
  if (!match) throw new Error('颜色格式无效')
  return {
    r: parseInt(match[1], 16),
    g: parseInt(match[2], 16),
    b: parseInt(match[3], 16),
  }
}

export function hueToHex(hue: number): string {
  const normalized = ((Math.round(hue) % 360) + 360) % 360
  const section = normalized / 60
  const chroma = 255
  const middle = Math.round(chroma * (1 - Math.abs((section % 2) - 1)))
  const colors = [
    [chroma, middle, 0], [middle, chroma, 0], [0, chroma, middle],
    [0, middle, chroma], [middle, 0, chroma], [chroma, 0, middle],
  ]
  return `#${colors[Math.floor(section)].map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

export function hexToHue(hex: string): number {
  const { r, g, b } = hexToRgb(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  if (delta === 0) return 0
  let hue = max === r ? ((g - b) / delta) % 6
    : max === g ? (b - r) / delta + 2
      : (r - g) / delta + 4
  hue = Math.round(hue * 60)
  return hue < 0 ? hue + 360 : hue
}
