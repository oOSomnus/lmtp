import {
  SettingsSelectorComponent,
  getSelectListTheme,
  type ExtensionContext,
} from '@earendil-works/pi-coding-agent'
import {
  Input,
  SelectList,
  Text,
  truncateToWidth,
  matchesKey,
  type SettingItem,
} from '@earendil-works/pi-tui'

export const groups = [
  'Models & Providers',
  'Web Search',
  'Subagents',
  'Memory',
  'Dreaming',
  'Context Compression',
  'Gortex',
  'pstack',
  'AskUser',
  'Loop',
  'TeamKit',
  'Skill Creator',
] as const
export type Group = (typeof groups)[number]
type Open = (group: Group) => Promise<void>
let open: Open | undefined
let installed = false
// pi handles /settings before dispatching extension commands. Confine access
// to SettingsList internals here and preserve all original rows and callbacks.
export function attachSettings(handler: Open) {
  open = handler
  if (!installed) {
    const proto = SettingsSelectorComponent.prototype
    const get = proto.getSettingsList
    if (typeof get !== 'function') return () => {}
    proto.getSettingsList = function () {
      const list = get.call(this)
      const state = list as unknown as { items: SettingItem[]; onCancel: () => void }
      if (
        open &&
        Array.isArray(state.items) &&
        typeof state.onCancel === 'function' &&
        !state.items.some((i) => i.id === 'lmtp-0')
      ) {
        state.items.unshift(
          ...groups.map((label, i): SettingItem => ({
            id: 'lmtp-' + i,
            label: 'lmtp · ' + label,
            currentValue: '›',
            description: 'Open ' + label + ' settings',
            submenu: (_, close) => {
              queueMicrotask(() => {
                close()
                state.onCancel()
                void open?.(label)
              })
              return new Text('', 0, 0)
            },
          })),
        )
      }
      return list
    }
    installed = true
  }
  return () => {
    if (open === handler) open = undefined
  }
}
export type UI = ExtensionContext['ui']
export async function menu(ui: UI, title: string, rows: string[]) {
  const value = await ui.select(title, rows)
  return value === undefined ? -1 : rows.indexOf(value)
}
export async function confirm(ui: UI, title: string, action: string) {
  return (await ui.select(title, ['Cancel', action], { blockedKind: 'permission' })) === action
}
export async function field(ui: UI, title: string, value = '', secret = false) {
  return ui.custom<string | undefined>((tui, theme, _, done) => {
    const input = new Input()
    if (!secret) input.setValue(value)
    input.onSubmit = (v) => done(v.trim())
    input.onEscape = () => done(undefined)
    return {
      invalidate() {},
      handleInput(data) {
        input.handleInput(data)
        tui.requestRender()
      },
      render(width) {
        return [
          theme.fg('accent', truncateToWidth(title, width)),
          ...(secret
            ? ['> ' + '•'.repeat(Math.min(input.getValue().length, Math.max(0, width - 3)))]
            : input.render(width)),
          theme.fg('dim', truncateToWidth('Enter save · Esc cancel', width)),
        ]
      },
    }
  })
}
export async function keyField(ui: UI, existing: string) {
  if (existing) {
    const n = await menu(ui, 'API key ••••••••', ['Replace', 'Clear'])
    if (n < 0) return
    if (n === 1) return (await confirm(ui, 'Remove saved key?', 'Remove')) ? '' : undefined
  }
  const key = await field(ui, 'API key', '', true)
  if (key && /[\s\x00-\x1f]/.test(key)) throw Error('Invalid API key')
  return key || undefined
}
export function endpoint(value: string) {
  const url = new URL(value)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[\r\n]/.test(value)
  )
    throw Error('Enter an HTTP(S) endpoint without credentials, query or fragment')
  return url.href.replace(/\/$/, '')
}
export function numberIn(value: string, min: number, max: number) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw Error('Enter an integer from ' + min + ' to ' + max)
  return n
}
export function pick(ui: UI, title: string, values: string[], selected = '') {
  return ui.custom<string | undefined>((tui, theme, _, done) => {
    const input = new Input({ placeholder: 'Filter models' })
    function create() {
      const list = new SelectList(
        values
          .filter((v) => v.toLowerCase().includes(input.getValue().toLowerCase()))
          .map((value) => ({ value, label: (value === selected ? '✓ ' : '  ') + value })),
        10,
        getSelectListTheme(),
        { maxPrimaryColumnWidth: 100 },
      )
      list.onSelect = (item) => done(item.value)
      list.onCancel = () => done(undefined)
      return list
    }
    let list = create()
    if (values.includes(selected)) list.setSelectedIndex(values.indexOf(selected))
    return {
      invalidate() {},
      render(width) {
        return [
          theme.fg('accent', truncateToWidth(title, width)),
          ...input.render(width),
          ...list.render(width),
        ]
      },
      handleInput(data) {
        if (matchesKey(data, 'escape')) return done(undefined)
        if (matchesKey(data, 'up') || matchesKey(data, 'down') || matchesKey(data, 'enter'))
          list.handleInput(data)
        else {
          input.handleInput(data)
          list = create()
        }
        tui.requestRender()
      },
    }
  })
}
