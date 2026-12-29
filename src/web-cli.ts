import { parseArgs } from 'node:util'
import { realpathSync, statSync } from 'node:fs'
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
  const cwd = realpathSync(values.project ?? process.cwd())
  if (!statSync(cwd).isDirectory()) throw Error('Expected project directory')
  process.chdir(cwd)
  return values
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
