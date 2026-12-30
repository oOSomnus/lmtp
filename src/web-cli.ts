import { parseArgs } from 'node:util'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dir } from './home.js'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export function webArgs(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      dev: { type: 'boolean' },
      project: { type: 'string' },
      port: { type: 'string', default: '30141' },
      'no-open': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log('lmtp web [--project directory] [--port 30141] [--no-open]')
    process.exit(0)
  }
  if (!/^\d+$/.test(values.port) || +values.port < 1 || +values.port > 65535) throw Error('Invalid port')
  values.port = String(Number(values.port))
  const cwd = realpathSync(values.project ?? process.cwd())
  if (!statSync(cwd).isDirectory()) throw Error('Expected project directory')
  process.chdir(cwd)
  return values
}

// Older launchers have no lock. Verify both processes before trusting a run
// record, since PIDs can be recycled and a suspended server cannot answer HTTP.
function linuxInstance(port: number) {
  if (process.platform !== 'linux') return
  const records = dir('agent', 'pi-web-run')
  for (const file of readdirSync(records)) {
    if (!/^\d+\.json$/.test(file)) continue
    try {
      const record = JSON.parse(readFileSync(join(records, file), 'utf8'))
      const { pid, nextPid } = record
      if (record.port !== port || file !== pid + '.json' || !Number.isSafeInteger(nextPid)) continue
      const child = readFileSync('/proc/' + nextPid + '/status', 'utf8')
      if (!/^Name:\s+next-server/m.test(child) || Number(child.match(/^PPid:\s+(\d+)/m)?.[1]) !== pid)
        continue
      const parent = readFileSync('/proc/' + pid + '/status', 'utf8')
      return { pid, suspended: [child, parent].some((s) => /^State:\s+[Tt]/m.test(s)) }
    } catch {
      // An incomplete record or a process that has already exited.
    }
  }
}

export function guardWeb(port: number) {
  const instance = linuxInstance(port)
  if (!instance) {
    // An idle write reservation on a dedicated file survives SIGTSTP and
    // is released by the OS even on SIGKILL. Never unlink a live lock file.
    const lock = new DatabaseSync(join(dir('runtime'), 'web-' + port + '.sqlite'))
    try {
      lock.exec('BEGIN IMMEDIATE')
      process.once('exit', () => lock.close())
      return true
    } catch (error) {
      lock.close()
      if ((error as { errcode?: number }).errcode !== 5) throw error // SQLITE_BUSY
    }
  }
  const url = 'http://127.0.0.1:' + port + '/?cwd=' + encodeURIComponent(process.cwd())
  const owner = instance ? ' (PID ' + instance.pid + ')' : ''
  console.error(
    instance?.suspended
      ? `LMTP Web${owner} is suspended on port ${port}. In the original shell, use jobs -l and fg %<job>, then Ctrl+C to stop it.`
      : `LMTP Web${owner} already owns port ${port}. Reuse ${url} or stop it with Ctrl+C in the original terminal.`,
  )
  return false
}

export async function launch(values: ReturnType<typeof webArgs>) {
  const bin = join(import.meta.dirname, '../../web/bin/pi-web.js')
  const password = randomBytes(18).toString('base64url')
  Object.assign(process.env, {
    PI_CODING_AGENT_DIR: process.env.LMTP_CODING_AGENT_DIR,
    LMTP_WEB_DEV: values.dev ? '1' : '0',
    PI_WEB_SKIP_VERSION_CHECK: '1',
    PI_WEB_PASSWORD: password,
    LMTP_WEB_MODULE: pathToFileURL(join(import.meta.dirname, 'web.js')).href,
    LMTP_WEB_CWD: process.cwd(),
    NEXT_TELEMETRY_DISABLED: '1',
  })
  console.log(
    'LMTP Web · http://127.0.0.1:' +
      values.port +
      '/?cwd=' +
      encodeURIComponent(process.cwd()) +
      '\nLocal password: ' +
      password,
  )
  process.argv = [
    process.execPath,
    bin,
    '--hostname',
    '127.0.0.1',
    '--port',
    values.port,
    ...(values['no-open'] ? ['--no-open'] : []),
  ]
  await import(pathToFileURL(bin).href)
}
