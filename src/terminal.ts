import { TuiAltScreen, TuiMainScreen } from '@earendil-works/pi-tui'

// A burst of OSC 4/10/11 replies can leak RGB fragments into stdin on WSL.
// Report an unavailable palette so pi renders with ANSI indices. Leave the
// keyboard decoder, bracketed paste and light/dark notifications untouched.
export function useWslTerminalColors() {
  for (const screen of [TuiAltScreen, TuiMainScreen]) {
    screen.prototype.queryTerminalColors = async () => ({})
  }
}
