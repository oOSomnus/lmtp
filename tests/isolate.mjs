// Load before the SDK resolves the application name and session directory.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const root = mkdtempSync(join(tmpdir(), 'lmtp-isolated-'))
process.once('exit', () => rmSync(root, { recursive: true, force: true }))
for (const key of Object.keys(process.env)) {
  if (/^(PI_PACKAGE_DIR|(PI|LMTP)_CODING_AGENT_(SESSION_)?DIR|BILI_CONFIG_FILE)$/.test(key))
    delete process.env[key]
}
for (const key of ['HOME', 'LMTP_HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR']) {
  const path = join(root, key)
  mkdirSync(path, { mode: 0o700 })
  process.env[key] = path
}
