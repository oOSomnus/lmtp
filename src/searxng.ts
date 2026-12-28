import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Agent, fetch } from 'undici'
import { dir } from './home.js'

const dispatcher = new Agent()
const script = resolve(import.meta.dirname, '../../scripts/searxng.py')
let starting: Promise<Service> | undefined
type Service = { origin: string; token: string; stop: () => void }

export class SearxError extends Error {}

function start() {
  const cwd = dir('searxng')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: cwd,
    TMPDIR: dir('searxng', 'tmp'),
    UV_NO_CONFIG: '1',
    UV_SYSTEM_CERTS: 'true',
    LANG: 'C.UTF-8',
  }
  for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE'])
    if (!name.endsWith('_PROXY') || process.env.NODE_USE_ENV_PROXY !== '0')
      env[name] = process.env[name.toLowerCase()] || process.env[name]
  const log = join(cwd, 'service.log')
  const fd = openSync(log, 'w', 0o600)
  const child = spawn('python3', ['-I', script], { cwd, env, stdio: ['ignore', 'pipe', fd] })
  closeSync(fd)
  const lines = createInterface({ input: child.stdout! })
  const stop = () => {
    child.kill()
  }
  process.once('exit', stop)
  const timer = setTimeout(stop, 600000)
  const ready = new Promise<Service>((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer)
      process.off('exit', stop)
      if (starting === ready) starting = undefined
      reject(new SearxError('SearXNG startup failed. Check python3 and ' + log))
    }
    child.once('error', fail)
    child.once('exit', fail)
    lines.once('line', (line) => {
      try {
        const { port, token } = JSON.parse(line)
        if (!Number.isInteger(port) || !/^[a-f0-9]{64}$/.test(token)) throw Error()
        clearTimeout(timer)
        lines.close()
        child.stdout!.destroy()
        child.unref()
        resolve({ origin: 'http://127.0.0.1:' + port, token, stop })
      } catch {
        stop()
      }
    })
  })
  return ready
}

async function localService(signal: AbortSignal) {
  signal.throwIfAborted()
  const pending = (starting ??= start())
  let cancel: () => void
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([pending, aborted])
  } finally {
    signal.removeEventListener('abort', cancel!)
  }
}

export async function localSearch(query: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const service = await localService(signal)
    const options = {
      dispatcher,
      headers: { Authorization: 'Bearer ' + service.token },
      redirect: 'error' as const,
    }
    try {
      const health = await fetch(service.origin + '/healthz', {
        ...options,
        signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      })
      if (!health.ok || (await health.text()) !== 'ok') throw Error()
      const params = new URLSearchParams({ q: query, format: 'json' })
      const response = await fetch(service.origin + '/search?' + params, {
        ...options,
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      })
      if (!response.ok) throw new SearxError('SearXNG HTTP ' + response.status)
      return await response.json()
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof SearxError) throw error
      service.stop()
      if (starting && (await starting) === service) starting = undefined
      if (attempt) throw new SearxError('Local SearXNG did not respond')
    }
  }
}
