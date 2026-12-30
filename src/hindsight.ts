import { createHash, createHmac, randomBytes } from 'node:crypto'
import {
  globSync,
  statSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  writeFileSync,
  chmodSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { Agent, fetch } from 'undici'
import { dir, json, root } from './home.js'

const direct = new Agent({ connect: { timeout: 1500 } })
const hostScript = resolve(import.meta.dirname, '../../scripts/hindsight.py')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function settings() {
  const home = dir('hindsight')
  const cfg = json(join(home, 'config.json'), {
    llm: { provider: 'pi', baseUrl: '', model: '', effort: 'default' },
    embeddings: { provider: 'local', model: '', source: '' },
    reranker: { provider: 'local' },
  })
  const path = join(home, 'credentials.json')
  const { apiKey } = json(path, { apiKey: '' })
  chmodSync(path, 0o600)
  return { home, cfg, apiKey }
}
export function configuredLLM(llm: ReturnType<typeof settings>['cfg']['llm']) {
  return (
    !!llm.model &&
    (llm.provider === 'pi'
      ? llm.model.includes('/')
      : llm.provider === 'openai' && /^https?:\/\//.test(llm.baseUrl))
  )
}
export function serviceEnvironment(revision: string) {
  const sub = (name: string) => dir('hindsight', name)
  const env: Record<string, string> = {
    HOME: sub('home'),
    PATH: process.env.PATH!,
    LANG: 'C.UTF-8',
    LMTP_REVISION: revision,
    XDG_DATA_HOME: sub('data'),
    XDG_CACHE_HOME: sub('cache'),
    XDG_CONFIG_HOME: sub('config'),
    XDG_STATE_HOME: sub('state'),
    XDG_RUNTIME_DIR: sub('runtime'),
    TMPDIR: sub('tmp'),
    HF_HOME: sub('models'),
    HF_HUB_DISABLE_TELEMETRY: '1',
    HF_HUB_DISABLE_XET: '1',
    UV_NO_CONFIG: '1',
    UV_CACHE_DIR: sub('cache/uv'),
    UV_PYTHON_INSTALL_DIR: sub('python'),
    UV_SYSTEM_CERTS: 'true',
    TIKTOKEN_CACHE_DIR: sub('cache/tiktoken'),
    LITELLM_LOCAL_MODEL_COST_MAP: 'True',
    PYTHONNOUSERSITE: '1',
    DO_NOT_TRACK: '1',
    NO_PROXY: '127.0.0.1,localhost',
  }
  for (const key of ['HTTPS_PROXY', 'HTTP_PROXY', 'SSL_CERT_FILE', 'NODE_USE_ENV_PROXY'])
    if (process.env[key]) env[key] = process.env[key]!
  return env
}
export class LocalService {
  constructor(
    readonly origin: string,
    private token: string,
  ) {}
  async call<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(this.origin + path, {
      dispatcher: direct,
      redirect: 'error',
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.token },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(180000), ...(signal ? [signal] : [])]),
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw Error('Hindsight HTTP ' + res.status + ' ' + path.split('/').at(-1))
    }
    return (await res.json()) as T
  }
}
// Read only cache metadata. Never show provider logs or credentials in the TUI.
export function memoryDownloads(home = join(root, 'hindsight')) {
  try {
    return globSync(join(home, 'models/hub/models--*/blobs/*.incomplete')).flatMap((path) => {
      const size = statSync(path, { throwIfNoEntry: false })?.size
      if (!size) return []
      const model = basename(dirname(dirname(path)))
        .split('--')
        .at(-1)
      return [{ model: model || '', size }]
    })
  } catch {
    return []
  }
}
export function downloadProgress(home?: string) {
  return memoryDownloads(home)
    .map(({ model, size }) => model + ' · ' + (size / 1048576).toFixed(1) + ' MiB downloaded')
    .join(' · ')
}
let startup: Promise<LocalService> | undefined
export function service() {
  return (startup ??= launch().finally(() => {
    startup = undefined
  }))
}
async function launch() {
  const { home, cfg, apiKey } = settings()
  if (!configuredLLM(cfg.llm)) throw Error('Select a Hindsight model via /settings → Memory')
  const runtime = dir('hindsight', 'runtime')
  const tokenFile = join(runtime, 'token')
  try {
    writeFileSync(tokenFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const token = readFileSync(tokenFile, 'utf8')
  if (!/^[0-9a-f]{64}$/.test(token)) throw Error('Invalid Hindsight instance token')
  const shared = cfg.llm.provider === 'pi'
  const bridge = resolve(import.meta.dirname, 'memory-bridge.js')
  const revision = createHmac('sha256', token)
    .update(JSON.stringify(cfg))
    .update(apiKey)
    .update(readFileSync(hostScript))
    .update(process.env.HTTPS_PROXY || '')
    .update(process.env.HTTP_PROXY || '')
    .update(shared ? readFileSync(resolve(import.meta.dirname, 'network.js')) : '')
    .update(shared ? readFileSync(bridge) : '')
    .update(shared ? readFileSync(resolve(import.meta.dirname, 'memory-model.js')) : '')
    .update(shared ? readFileSync(resolve(import.meta.dirname, 'common.js')) : '')
    .digest('hex')
  const env = serviceEnvironment(revision)
  if (shared) {
    env.LMTP_NODE = process.execPath
    env.LMTP_MEMORY_BRIDGE = bridge
  }
  const file = join(runtime, 'server.json')
  async function probe() {
    if (!existsSync(file)) return
    const { port } = JSON.parse(readFileSync(file, 'utf8'))
    if (!Number.isInteger(port) || port < 1 || port > 65535) return
    const api = new LocalService('http://127.0.0.1:' + port, token)
    const nonce = randomBytes(24).toString('hex')
    const res = await fetch(api.origin + '/lmtp/probe', {
      dispatcher: direct,
      redirect: 'error',
      headers: { 'x-lmtp-challenge': nonce },
      signal: AbortSignal.timeout(1500),
    }).catch(() => null)
    if (!res) return
    const proof = (await res.json()) as { proof: string; revision: string }
    if (
      proof.proof !==
      createHmac('sha256', token)
        .update(nonce + proof.revision)
        .digest('hex')
    )
      throw Error('Unrecognized Hindsight instance')
    if (proof.revision === env.LMTP_REVISION) return api
    await api.call('/lmtp/stop', {})
    for (let i = 0; i < 100 && existsSync(file); i++) await sleep(150)
    if (existsSync(file)) throw Error('Waiting for previous memory service to stop')
  }
  const ready = await probe()
  if (ready) return ready
  const log = join(dir('hindsight', 'logs'), 'server.log')
  function startHost() {
    const fd = openSync(log, 'a', 0o600)
    try {
      const proc = spawn('python3', ['-I', hostScript], {
        cwd: home,
        env,
        detached: true,
        stdio: ['ignore', fd, fd],
      })
      proc.on('error', () => {
        failed = true
      })
      proc.unref()
      return proc
    } finally {
      closeSync(fd)
    }
  }
  let failed = false
  let proc = startHost()
  // Another terminal can own the startup lock before its server accepts requests.
  // If that host exits during initialization, retry acquiring the lock.
  const deadline = Date.now() + 75 * 60_000
  let retryAt = Date.now() + 10000
  while (!failed && Date.now() < deadline) {
    await sleep(500)
    const api = await probe()
    if (api) return api
    if (proc.signalCode || (proc.exitCode !== null && proc.exitCode !== 75)) break
    if (proc.exitCode === 75 && Date.now() >= retryAt) {
      proc = startHost()
      retryAt = Date.now() + 10000
    }
  }
  throw Error('Hindsight startup failed. See ' + log)
}
export type Hit = { tags?: string[]; id: string; text: string; document_id?: string; type?: string }
export type Entry = { text: string; file: string; head: string; branch: string; source: string }
export type DocumentRow = {
  tags?: string[]
  id: string
  updated_at?: string
  document_metadata?: Partial<Entry>
}
export class Bank {
  constructor(
    readonly api: LocalService,
    readonly id: string,
    readonly tags: string[],
    readonly writeTag?: string,
    readonly owned = tags,
    readonly owner?: string,
    readonly guard?: <T>(work: () => Promise<T>) => Promise<T>,
    readonly clear?: (expected?: string[], valid?: () => boolean) => Promise<void>,
  ) {
    if (!tags.length || tags.some((t) => !t) || (writeTag && !tags.includes(writeTag)))
      throw Error('Invalid memory scope')
  }
  get filter() {
    return { tags: this.tags, tags_match: 'any_strict' }
  }
  documentId(text: string) {
    if (!this.writeTag) throw Error('Read-only memory scope')
    return hash(this.writeTag + '\0' + text)
  }

  private call<T>(path: string, body?: unknown, method?: string, signal?: AbortSignal) {
    return this.api.call<T>('/v1/default/banks/' + this.id + path, body, method, signal)
  }
  async remove(expected?: string[], valid?: () => boolean) {
    if (!this.clear) throw Error('Only branch memory can be cleared')
    await this.clear(expected, valid)
  }
  async configure(auto: boolean) {
    await this.call('', {}, 'PUT')
    await this.call('/config', { updates: { enable_auto_consolidation: auto } }, 'PATCH')
  }
  async save(entry: Entry) {
    const { text, ...metadata } = entry
    const id = this.documentId(text)
    const save = async () => {
      const response = await this.call<{ success: boolean }>('/memories', {
        items: [
          { content: text, metadata, document_id: id, tags: [this.writeTag], observation_scopes: 'combined' },
        ],
        async: false,
      })
      if (!response.success) throw Error('Hindsight retain failed')
      return id
    }
    return this.guard ? this.guard(save) : save()
  }
  async recall(query: string, signal?: AbortSignal) {
    return (
      await this.call<{ results: Hit[] }>(
        '/memories/recall',
        { query, ...this.filter, budget: 'low', max_tokens: 1600 },
        'POST',
        signal,
      )
    ).results.filter((hit) => hit.tags?.length === 1 && this.tags.includes(hit.tags[0]))
  }
  async reflect(query: string, signal?: AbortSignal) {
    return (
      await this.call<{ text: string }>(
        '/reflect',
        { query, ...this.filter, budget: 'low', max_tokens: 1400 },
        'POST',
        signal,
      )
    ).text
  }
  async consolidate() {
    const { operation_id } = await this.call<{ operation_id: string }>('/consolidate', {
      observation_scopes: this.owned.map((t) => [t]),
    })
    return operation_id
  }
  async operations() {
    const data = await this.call<{ operations: { id: string; status: string; operation_type: string }[] }>(
      '/operations?limit=5',
    )
    return data.operations.map(({ id, status, operation_type }) => ({ id, status, operation_type }))
  }
  async ids() {
    return (await this.documents()).map((d) => d.id)
  }
  async documents() {
    const docs: DocumentRow[] = []
    for (;;) {
      const page = await this.call<{ items: DocumentRow[] }>('/documents?limit=100&offset=' + docs.length)
      docs.push(...page.items)
      if (page.items.length < 100)
        return docs.filter((d) => d.tags?.length === 1 && this.tags.includes(d.tags[0]))
    }
  }
  async document(id: string) {
    const doc = await this.call<{
      tags: string[]
      original_text: string
      document_metadata: Omit<Entry, 'text'>
    }>('/documents/' + encodeURIComponent(id))
    if (doc.tags?.length !== 1 || !this.tags.includes(doc.tags[0]))
      throw Error('Document outside memory scope')
    return doc
  }
}
