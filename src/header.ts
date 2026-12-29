import { createRequire } from 'node:module'
import { keyText, type Theme } from '@earendil-works/pi-coding-agent'
import { foregroundAnsi, matchesKey, rgbColor, visibleWidth, truncateToWidth } from '@earendil-works/pi-tui'
import type { UI } from './settings-ui.js'

const version = createRequire(import.meta.url)('../../package.json').version
// Offset each scanline for italics, then project exposed edges one cell down and right.
function blockLogo(slant: boolean, depth: boolean) {
  const face = [
    '██     ██   ██  ██████  █████▄',
    '██     ███▄███    ██    ██  ██',
    '██     ██ ▀ ██    ██    █████▀',
    '██     ██   ██    ██    ██    ',
    '█████  ██   ██    ██    ██    ',
  ]
  const width = face[0].length + (slant ? face.length - 1 : 0) + Number(depth)
  const rows = face.map((line, i) => (' '.repeat(slant ? face.length - 1 - i : 0) + line).padEnd(width))
  if (!depth) return rows
  rows.push(' '.repeat(width))
  return rows.map((row, y) =>
    [...row]
      .map((ch, x) => {
        if (ch !== ' ') return ch
        if (row[x - 1] === '█') return '▓'
        if (rows[y - 1]?.[x - 1]?.trim()) return '▒'
        return ch
      })
      .join(''),
  )
}

const displayFonts = [
  { name: 'Drift 3D', lines: blockLogo(true, true) },
  { name: 'Slant', lines: blockLogo(true, false) },
  { name: 'Vault 3D', lines: blockLogo(false, true) },
]
const classicFonts = [
  { name: 'Cipher', lines: ['█    █▄ ▄█ ▀▀█▀▀ █▀▀▄', '█    █ ▀ █   █   █▄▄▀', '▀▀▀▀ ▀   ▀   ▀   ▀   '] },
  { name: 'Circuit', lines: ['╷    ╭╮ ╭╮ ──┬── ╭──╮', '│    │╰─╯│   │   ├──╯', '╰─── ╵   ╵   ╵   ╵   '] },
  { name: 'Grid', lines: ['║    ╔╗ ╔╗ ══╦══ ╔══╗', '║    ║╚═╝║   ║   ╠══╝', '╚═══ ║   ║   ║   ║   '] },
  { name: 'Shell', lines: ['[ L M T P ]_'] },
  { name: 'Pixel', lines: ['█   █▄ ▄█ ▀█▀ █▀█', '█▄▄ █ ▀ █  █  █▀ '] },
]
const fonts = [...classicFonts, ...displayFonts]
const palettes = [
  { name: 'Matrix', stops: [0xbaff88, 0x32ff73, 0x00c886] },
  { name: 'Ice', stops: [0xa6fffa, 0x00dfff, 0x518aff] },
  { name: 'Voltage', stops: [0x67e8ff, 0x9970ff, 0xff49dc] },
  { name: 'Amber', stops: [0xffed99, 0xffb020, 0xff6338] },
  { name: 'Infrared', stops: [0xff986f, 0xff375f, 0xe445aa] },
  { name: 'Aurora', stops: [0x14b6c4, 0x4e91f5, 0xa16ef5, 0xe65da7] },
]
type Style = { font: string; palette: string }

function wordmark(style: Style, theme: Theme) {
  const { lines } = fonts.find((f) => f.name === style.font) ?? fonts[0]
  const { stops } = palettes.find((p) => p.name === style.palette) ?? palettes[0]
  if (process.env.NO_COLOR) return lines
  return lines.map(
    (line) =>
      [...line]
        .map((ch, i) => {
          if (ch === ' ') return ch
          const t = (i * (stops.length - 1)) / (line.length - 1)
          const j = Math.min(Math.floor(t), stops.length - 2)
          const [r, g, b] = [16, 8, 0].map((shift) => {
            const a = (stops[j] >> shift) & 255
            const b = (stops[j + 1] >> shift) & 255
            const light = ch === '▓' ? 0.65 : ch === '▒' ? 0.45 : 1
            return Math.round((a + (b - a) * (t - j)) * light)
          })
          return foregroundAnsi(rgbColor(r, g, b), theme.getColorMode()) + ch
        })
        .join('') + '\x1b[39m',
  )
}

export function chooseLogo(ui: UI, current: Style) {
  return ui.custom<Style | undefined>((tui, theme, _, done) => {
    let font = Math.max(
      0,
      fonts.findIndex((f) => f.name === current.font),
    )
    let palette = Math.max(
      0,
      palettes.findIndex((p) => p.name === current.palette),
    )
    const style = () => ({ font: fonts[font].name, palette: palettes[palette].name })
    return {
      invalidate() {},
      handleInput(key) {
        if (matchesKey(key, 'escape')) return done(undefined)
        if (matchesKey(key, 'enter')) return done(style())
        if (matchesKey(key, 'up')) font = (font + fonts.length - 1) % fonts.length
        if (matchesKey(key, 'down')) font = (font + 1) % fonts.length
        if (matchesKey(key, 'left')) palette = (palette + palettes.length - 1) % palettes.length
        if (matchesKey(key, 'right')) palette = (palette + 1) % palettes.length
        tui.requestRender()
      },
      render(width) {
        const selected = style()
        const lines = [theme.fg('accent', ' LMTP / LOGO'), '']
        const page = displayFonts.includes(fonts[font]) ? displayFonts : classicFonts
        const all =
          tui.terminal.rows >= 9 + page.reduce((n, f) => n + f.lines.length + 1, 0) &&
          width >= 13 + Math.max(...page.map((f) => f.lines[0].length))
        lines[0] += theme.fg('dim', '   ' + (font + 1) + '/' + fonts.length)
        for (const f of all ? page : [fonts[font]]) {
          const active = f.name === selected.font
          const label = (active ? ' › ' : '   ') + f.name.padEnd(10)
          const art = width < f.lines[0].length ? ['LMTP'] : wordmark({ ...selected, font: f.name }, theme)
          if (!all) lines.push(label)
          art.forEach((row, i) =>
            lines.push(
              (all
                ? i === Math.floor(art.length / 2)
                  ? active
                    ? theme.fg('accent', label)
                    : theme.fg('dim', label)
                  : ' '.repeat(13)
                : ' '.repeat(Math.min(3, Math.max(0, width - visibleWidth(row))))) + row,
            ),
          )
          lines.push('')
        }
        lines.push(
          ' ◀ ' +
            selected.palette +
            ' ▶  ' +
            (palette + 1) +
            '/' +
            palettes.length +
            (process.env.NO_COLOR ? '  NO_COLOR' : ''),
        )
        lines.push(' ↑↓ Font   ←→ Color', ' Enter Save   Esc Cancel')
        return lines.map((s) => truncateToWidth(s, width))
      },
    }
  })
}

export function startupHeader(theme: Theme, style: Style) {
  return {
    invalidate() {},
    render(width: number) {
      const plain = process.env.TERM === 'dumb' || !!process.env.NO_COLOR
      const compact =
        width < 44 || process.env.TERM === 'dumb' || process.env.TERM_PROGRAM === 'Apple_Terminal'
      const logo = compact ? ['LMTP'] : wordmark(style, theme)
      const label = (s: string) => (plain ? s : theme.fg('muted', s))
      const lines = logo.map((row) => ' ' + row)
      lines[0] += (visibleWidth(lines[0]) + 4 + version.length > width ? ' ' : '   ') + label('v' + version)
      if (lines.length === 1) lines.push(' ')
      else lines[1] += '   '
      let separator = ''
      for (const [key, hint] of [
        [keyText('app.interrupt'), 'interrupt'],
        [keyText('app.clear'), 'clear'],
        [keyText('app.exit'), 'exit (empty)'],
      ]) {
        if (!key) continue
        const next = lines[1] + separator + (plain ? key : theme.fg('accent', key)) + label(' ' + hint)
        if (visibleWidth(next) > width) break
        lines[1] = next
        separator = label(' · ')
      }
      if (lines.length >= 3 && visibleWidth(lines[2]) + 20 <= width)
        lines[2] += '   ' + label('/logo  customize')
      return lines.map((s) => truncateToWidth(s, width))
    },
  }
}
