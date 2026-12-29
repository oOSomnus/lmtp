import { noteFallback } from './runtime.js'
import { appendFileSync } from 'node:fs'
import { TuiAltScreen, TuiMainScreen } from '@earendil-works/pi-tui'

// A burst of OSC 4/10/11 replies can leak RGB fragments into stdin on WSL.
// Report an unavailable palette so pi renders with ANSI indices. Leave the
// keyboard decoder, bracketed paste and light/dark notifications untouched.
export function useWslTerminalColors() {
  for (const screen of [TuiAltScreen, TuiMainScreen]) {
    screen.prototype.queryTerminalColors = async () => ({})
  }
}

// Bili writes these fallback diagnostics directly over Pi's active editor.
export function routeBiliDiagnostics(file: string, report: typeof console.error) {
  return (...args: unknown[]) => {
    const [message] = args
    if (
      args.length === 1 &&
      typeof message === 'string' &&
      /^bili-plugin: (legacy id lane|envelope) bail — /.test(message)
    ) {
      try {
        noteFallback(message)
        appendFileSync(file, message + '\n', { mode: 0o600 })
        return
      } catch {
        // Keep diagnostics available if the log cannot be written.
      }
    }
    report(...args)
  }
}
