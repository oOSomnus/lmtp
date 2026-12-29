import { mkdirSync, statSync, realpathSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { homedir } from 'node:os'

export const root = resolve(process.env.LMTP_HOME || join(homedir(), '.lmtp'))
export function dir(...names: string[]) {
  const path = join(root, ...names)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  return path
}
export function json<T>(path: string, defaults: T): T {
  if (!existsSync(path)) {
    try {
      writeFileSync(path, JSON.stringify(defaults, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  return { ...defaults, ...JSON.parse(readFileSync(path, 'utf8')) }
}
function checkRoot() {
  let path = root
  while (!existsSync(path)) path = dirname(path)
  path = realpathSync(path)
  while (dirname(path) !== path) {
    if (
      existsSync(join(path, '.git', 'HEAD')) ||
      statSync(join(path, '.git'), { throwIfNoEntry: false })?.isFile()
    )
      throw Error('LMTP_HOME must be outside Git working trees')
    path = dirname(path)
  }
}
export function isolate() {
  checkRoot()
  process.umask(0o077)
  for (const key of Object.keys(process.env)) {
    if (
      /^(PI_|OMP_|BILI_|ACP_|BILLION_|DEJA_|HINDSIGHT_|OTEL_|COPILOT_|GORTEX_|LMTP_|AWS_|GOOGLE_|AZURE_|CLAUDE_|CODEX_|ANTHROPIC_|OPENAI_|XDG_)|(_TOKEN|_API_KEY|_CREDENTIALS|_API_BASE|_BASE_URL)$/.test(
        key,
      )
    )
      delete process.env[key]
  }
  Object.assign(process.env, {
    HOME: dir('home'),
    LMTP_HOME: root,
    LMTP_CODING_AGENT_DIR: dir('agent'),
    PI_PACKAGE_DIR: resolve(import.meta.dirname, '../..'),
    XDG_CONFIG_HOME: dir('config'),
    XDG_CACHE_HOME: dir('cache'),
    XDG_DATA_HOME: dir('data'),
    XDG_RUNTIME_DIR: dir('runtime'),
    XDG_STATE_HOME: dir('state'),
    TMPDIR: dir('tmp'),
    BILI_CONFIG_FILE: join(dir('bili'), 'billion-context.json'),
    BILI_SESSIONS_DIR: dir('bili', 'sessions'),
  })
}
export type Threshold = { type: 'percent' | 'tokens'; value: number }
function threshold(input: unknown): Threshold | undefined {
  const t = input as Threshold
  if (!Number.isSafeInteger(t?.value) || t.value < 1) return
  if (t.type === 'tokens' || (t.type === 'percent' && t.value <= 90)) return t
}
export const defaults = {
  logo: { font: 'Cipher', palette: 'Matrix' },
  search: { enabled: true, model: '', effort: 'default', engine: 'searxng', apiKey: '', searxngUrl: '' },
  gortex: true,
  pstack: true,
  askUser: true,
  loop: true,
  teamKit: true,
  skillCreator: true,
  compaction: 'billion',
  compression: {
    default: { type: 'percent', value: 30 } as Threshold,
    models: {} as Record<string, Threshold>,
  },
  runtime: { strategy: 'auto', maxCost: 0, maxSeconds: 0, hardLimit: false },
  subagents: {
    enabled: true,
    model: '',
    effort: 'inherit',
    max: 8,
    isolation: 'shared',
    autoCleanup: true,
    showTasks: true,
    roles: {} as Record<string, import('./roles.js').Role>,
  },
  memory: { backend: 'hindsight', enabled: false },
  dreaming: { enabled: false },
}
export type Config = typeof defaults
export function configuration() {
  const cfg: Config & { compressionPercent?: number } = json(join(dir(), 'config.json'), defaults)
  // A missing section retains the default reference after json()'s shallow merge.
  const compression = cfg.compression === defaults.compression ? undefined : cfg.compression
  const legacy = threshold({ type: 'percent', value: cfg.compressionPercent })
  cfg.compression = {
    default: threshold(compression?.default) ?? legacy ?? defaults.compression.default,
    models: Object.fromEntries(
      Object.entries(cfg.compression?.models ?? {}).filter(([key, t]) => key.includes('/') && threshold(t)),
    ),
  }
  delete cfg.compressionPercent
  // Migrate the previous unconfigured Brave default without changing explicit choices.
  if (cfg.search.engine === 'brave' && !cfg.search.apiKey && !cfg.search.effort) cfg.search.engine = 'searxng'
  for (const k of ['runtime', 'search', 'subagents', 'memory', 'dreaming'] as const)
    Object.assign(cfg, { [k]: { ...defaults[k], ...cfg[k] } })
  return cfg
}
