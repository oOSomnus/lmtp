import { join } from 'node:path'
import { configuration, root, type Config } from './home.js'
import { atomic } from './repository.js'
export function save(cfg: Config, change: Partial<Config>) {
  const next = { ...configuration(), ...change }
  atomic(join(root, 'config.json'), next)
  // Tools retain references to their section across settings updates.
  for (const key of ['search', 'subagents', 'memory', 'dreaming'] as const) Object.assign(cfg[key], next[key])
  cfg.gortex = next.gortex
  cfg.pstack = next.pstack
  cfg.compaction = next.compaction
  cfg.compressionPercent = next.compressionPercent
}
