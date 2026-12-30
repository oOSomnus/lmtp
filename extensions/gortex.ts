import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { dir } from '../src/home.js'
import { result } from '../src/common.js'
import { git } from '../src/repository.js'

const version = 'v0.64.14'
const sums: Record<string, string> = {
  linux_amd64: 'b7afa946a6411108de6edcc61a614b93078d8aa1a891c6582d90a69b4e391ff9',
  linux_arm64: 'a107140a50ef0e82834bca8764dc1edb61c00e8febfe884110846c12d60afdd4',
  darwin_amd64: 'efdcb4859964580069402bec54de7ae98159762758f5874248ffbf4dfa222e61',
  darwin_arm64: '748ecf1ed46fc943c0d5216b77ae112d8b9064e5d5fdbb66555ad7da6006a523',
}
async function binary() {
  const platform = process.platform + '_' + (process.arch === 'x64' ? 'amd64' : process.arch)
  const target = join(dir('bin'), 'gortex-' + version)
  if (existsSync(target)) return target
  if (!sums[platform]) throw Error('Unsupported Gortex platform')
  const tmp = mkdtempSync(join(dir('bin'), 'install-'))
  try {
    const res = await fetch(
      'https://github.com/zzet/gortex/releases/download/' + version + '/gortex_' + platform + '.tar.gz',
      { signal: AbortSignal.timeout(180000) },
    )
    if (!res.ok) throw Error('Gortex download HTTP ' + res.status)
    const buf = Buffer.from(await res.arrayBuffer())
    if (createHash('sha256').update(buf).digest('hex') !== sums[platform])
      throw Error('Invalid Gortex checksum')
    writeFileSync(join(tmp, 'archive'), buf)
    execFileSync('tar', ['xzf', 'archive', 'gortex'], { cwd: tmp, stdio: 'ignore' })
    renameSync(join(tmp, 'gortex'), target)
    return target
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
function environment() {
  const home = dir('gortex')
  const env = {
    HOME: home,
    PATH: process.env.PATH!,
    TMPDIR: dir('tmp'),
    XDG_RUNTIME_DIR: dir('runtime'),
    XDG_CACHE_HOME: dir('gortex', 'cache'),
    XDG_CONFIG_HOME: dir('gortex', 'config'),
    XDG_DATA_HOME: dir('gortex', 'data'),
  }
  return { env, home }
}
export async function graphInfo(cwd: string, rebuild = false) {
  const { service, repositories } = await graphStatus(cwd, rebuild)
  return [version, service, repositories].join('\n')
}
export async function graphStatus(cwd: string, rebuild = false) {
  const { env, home } = environment()
  const cmd = await binary()
  const run = async (...args: string[]) =>
    (await promisify(execFile)(cmd, args, { env, cwd: home, timeout: 90000 })).stdout
  if (rebuild) {
    const path = git(cwd, 'rev-parse', '--show-toplevel')
    if (!path) throw Error('Requires Git')
    const client = await connect(cwd)
    try {
      await run('repos', 'reconcile', path, '--index', path)
      await run('track', path, '--wait', '--wait-timeout', '60s', '--require-fresh')
    } finally {
      await client.close()
    }
  }
  return {
    version,
    service: await run('daemon', 'status').catch(() => 'Daemon stopped'),
    repositories: await run('repos').catch(() => 'No index'),
  }
}
export async function connect(cwd: string) {
  const path = git(cwd, 'rev-parse', '--show-toplevel')
  if (!path) throw Error('Gortex requires a Git worktree')
  const command = await binary()
  const client = new Client({ name: 'lmtp', version: '0.1.0' })
  const { env, home } = environment()
  const invoke = (args: string[]) => promisify(execFile)(command, args, { env, cwd: home, timeout: 60000 })
  try {
    await invoke(['daemon', 'start', '--detach'])
  } catch (e) {
    if (!/already running/i.test(String(e))) throw e
  }
  const deadline = Date.now() + 30000
  for (;;) {
    try {
      await invoke(['track', path, '--loading-wait', '20s', '--wait', '--wait-timeout', '30s'])
      break
    } catch (e) {
      if ((e as { code?: number }).code !== 75 || Date.now() >= deadline) throw e
      await delay(800)
    }
  }
  const transport = new StdioClientTransport({
    command,
    cwd: path,
    env: { ...env, PWD: path },
    stderr: 'ignore',
    args: ['mcp', '--tools', 'nav', '--tools-mode', 'hide'],
  })
  try {
    await client.connect(transport)
    return client
  } catch (e) {
    await transport.close()
    throw e
  }
}
export function gortex(pi: ExtensionAPI) {
  let pending: Promise<Client> | undefined
  pi.on('session_shutdown', async () => {
    await pending?.then(
      (c) => c.close(),
      () => {},
    )
    pending = undefined
  })
  pi.registerTool({
    name: 'gortex',
    label: 'Gortex',
    description:
      'Call the local code graph. Omit name to list tools, pass name alone for its schema, then name and args (even {}) to query.',
    promptSnippet: 'Query Gortex for symbols, callers and impact. Start with {}.',
    parameters: Type.Object({
      name: Type.Optional(Type.String()),
      args: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    }),
    async execute(_, p, signal, _update, ctx) {
      const client = await (pending ??= connect(ctx.cwd).catch((e) => {
        pending = undefined
        throw e
      }))
      const list = await client.listTools()
      if (!p.name)
        return result(
          JSON.stringify(
            list.tools.map((t) => ({ name: t.name, description: t.description?.slice(0, 180) })),
          ).slice(0, 40000),
        )
      const tool = list.tools.find((t) => t.name === p.name)
      if (!tool) throw Error('Unknown Gortex query')
      if (!p.args) return result(JSON.stringify(tool.inputSchema))
      const out = await client.callTool({ name: p.name, arguments: p.args || {} }, undefined, { signal })
      return result(JSON.stringify(out.content).slice(0, 40000))
    },
  })
}
