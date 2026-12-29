import { join } from 'node:path'
import { configuration, root, type Config } from './home.js'
import { atomic } from './repository.js'
export function save(cfg: Config, change: Partial<Config>) {
  const next = { ...configuration(), ...change }
  atomic(join(root, 'config.json'), next)
  // Tools retain references to their section across settings updates.
  for (const key of ['runtime', 'search', 'subagents', 'memory', 'dreaming'] as const)
    Object.assign(cfg[key], next[key])
  cfg.logo = next.logo
  cfg.gortex = next.gortex
  for (const k of ['pstack', 'askUser', 'loop', 'teamKit', 'skillCreator'] as const) cfg[k] = next[k]
  cfg.compaction = next.compaction
  cfg.compression = next.compression
}
