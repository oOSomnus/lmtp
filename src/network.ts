import { execFileSync } from 'node:child_process'
import { release } from 'node:os'
import { join } from 'node:path'
import undici, { Agent, EnvHttpProxyAgent, setGlobalDispatcher } from 'undici'

type ProxySettings = { http?: string; https?: string }

function proxyUrl(address?: string) {
  if (!address) return
  try {
    const u = new URL(address.includes('://') ? address : 'http://' + address)
    if (
      !['http:', 'https:'].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.pathname !== '/' ||
      u.search ||
      u.hash
    )
      return
    return u.origin
  } catch {
    return
  }
}

export function windowsProxy(output: string): ProxySettings {
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+(?:0x0*1|1)\s*$/im.test(output)) return {}
  const server = output.match(/^\s*ProxyServer\s+REG_SZ\s+([^\r\n]+)/im)?.[1].trim()
  if (!server) return {}
  if (!server.includes('=')) return { http: proxyUrl(server), https: proxyUrl(server) }
  const byProtocol = new Map(
    server.split(';').map((pair) => {
      const [name, address] = pair.split('=')
      return [name.trim().toLowerCase(), proxyUrl(address?.trim())]
    }),
  )
  return { http: byProtocol.get('http'), https: byProtocol.get('https') }
}

function systemProxy(): ProxySettings {
  const native = process.platform === 'win32'
  if (!native && !/microsoft|wsl/i.test(release())) return {}
  const reg = native
    ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
    : '/mnt/c/Windows/System32/reg.exe'
  try {
    return windowsProxy(
      execFileSync(reg, ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], {
        encoding: 'utf8',
        timeout: 1500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    )
  } catch {
    return {}
  }
}

export function applyProxy(env: NodeJS.ProcessEnv, windows: ProxySettings) {
  if (env.NODE_USE_ENV_PROXY === '0') return
  const http = windows.http || env.http_proxy || env.HTTP_PROXY
  const https = windows.https || env.https_proxy || env.HTTPS_PROXY || http
  if (http) env.http_proxy = env.HTTP_PROXY = http
  if (https) env.https_proxy = env.HTTPS_PROXY = https
  const bypass = new Set(
    (env.no_proxy || env.NO_PROXY || '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
  )
  for (const host of ['localhost', '127.0.0.1', '::1']) bypass.add(host)
  env.no_proxy = env.NO_PROXY = [...bypass].join(',')
}

function createAgent() {
  const Client = process.env.NODE_USE_ENV_PROXY === '0' ? Agent : EnvHttpProxyAgent
  return new Client({ connectTimeout: 25000, allowH2: false })
}
let agent: ReturnType<typeof createAgent> | undefined

// Pi OAuth uses global fetch even when a model-specific fetch is supplied.
export function configureNetwork() {
  if (process.env.NODE_USE_ENV_PROXY !== '0') applyProxy(process.env, systemProxy())
  agent = createAgent()
  setGlobalDispatcher(agent)
}

// Keep independent model calls outside Billion Context's chat fetch wrapper.
export const modelFetch: typeof fetch = (input, init) => {
  const options = { ...init, dispatcher: (agent ??= createAgent()) }
  return (undici.fetch as unknown as typeof fetch)(input, options)
}
