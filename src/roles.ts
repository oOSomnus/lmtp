import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { dir, type Config } from './home.js'
export type Role = { prompt?: string; model?: string; effort?: string; isolation?: string }
export const modes = ['shared', 'readonly', 'worktree']
export function roles(cfg: Config) {
  const all = new Map<string, Role>([
    ['general', {}],
    ['architect', { isolation: 'readonly', prompt: 'Design interfaces and describe tradeoffs.' }],
    ['researcher', { isolation: 'readonly', prompt: 'Investigate and cite evidence.' }],
    ['worker', { prompt: 'Implement the scoped change and verify it.' }],
    [
      'reviewer',
      {
        isolation: 'readonly',
        prompt: 'Review independently and report concrete defects with file locations.',
      },
    ],
    ['verifier', { isolation: 'worktree', prompt: 'Run checks and report reproducible evidence.' }],
  ])
  const path = dir('agents')
  for (const file of readdirSync(path)) {
    if (!/^[a-z][a-z0-9_-]*\.json$/.test(file)) continue
    const name = file.slice(0, -5)
    const role = JSON.parse(readFileSync(join(path, file), 'utf8'))
    if (
      !role ||
      typeof role !== 'object' ||
      Array.isArray(role) ||
      Object.values(role).some((v) => typeof v !== 'string')
    )
      throw Error('Invalid role ' + name)
    all.set(name, { ...all.get(name), ...role })
  }
  for (const [name, role] of Object.entries(cfg.subagents.roles)) all.set(name, { ...all.get(name), ...role })
  return all
}
