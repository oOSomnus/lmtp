import { Type } from 'typebox'
import { result } from '../src/common.js'
import { join } from 'node:path'
import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { dir, root } from '../src/home.js'
import { installResource, revision } from '../src/resources.js'
import { skillCommands } from '../src/skill-commands.js'

export const kit = join(root, 'plugins', 'team-kit', revision + '-lmtp2')
export const kitCommands = new Map(
  ['control-cli', 'control-ui', 'deslop'].map((n) => [n, 'skills/' + n + '/SKILL.md']),
)
export async function installKit() {
  dir('plugins', 'team-kit')
  await installResource(
    'cursor-team-kit',
    kit,
    ['/LICENSE', ...[...kitCommands.values()].map((p) => '/' + p)],
    (tree) => {
      copyFileSync(new URL('../../scripts/control-ui.mjs', import.meta.url), join(tree, 'control-ui.mjs'))
      for (const [name, path] of kitCommands) {
        const file = join(tree, path)
        const kind = name === 'control-ui' ? 'ui' : 'cli'
        const guidance =
          '\n\n## lmtp local execution\n\nKeep new probes, logs, profiles and evidence under $LMTP_WORKSPACE/artifacts/' +
          kind +
          '. Reuse project tooling without installing anything in the checkout. If required tools are unavailable report the exact missing prerequisite. Use only isolated test accounts and data.'
        const browser =
          name === 'control-ui'
            ? ' For a screenshot and accessibility tree use node "$LMTP_TEAM_KIT/control-ui.mjs" http://127.0.0.1:PORT /absolute/path/to/chromium. Use a fresh profile for all browser tests.'
            : ''
        const text = readFileSync(file, 'utf8')
          .replace(/"\/tmp\/([^"]+\.png)"/g, 'process.env.LMTP_WORKSPACE + "/artifacts/ui/$1"')
          .replaceAll('`/tmp`', '`$LMTP_WORKSPACE/artifacts/' + kind + '`')
        writeFileSync(file, text + guidance + browser + '\n')
      }
    },
  )
}
export function teamKit(pi: ExtensionAPI) {
  async function prepare() {
    await installKit()
    for (const k of ['cli', 'ui'])
      mkdirSync(join(process.env.LMTP_WORKSPACE!, 'artifacts', k), { recursive: true })
  }
  pi.registerTool({
    name: 'team_kit',
    label: 'TeamKit',
    description: 'Read local verification or cleanup guidance. Choose control-cli, control-ui or deslop.',
    parameters: Type.Object({ name: Type.String() }),
    async execute(_, p) {
      const path = kitCommands.get(p.name)
      if (!path) throw Error('Unknown TeamKit skill')
      await prepare()
      return result(readFileSync(join(kit, path), 'utf8') + '\nWorkspace: ' + process.env.LMTP_WORKSPACE)
    },
  })
  skillCommands(pi, 'TeamKit', kitCommands, async (name, path, args) => {
    await prepare()
    const file = join(kit, path)
    return `<skill name="${name}" location="${file}">\n${readFileSync(file, 'utf8')}\n</skill>\nWorkspace: ${process.env.LMTP_WORKSPACE}\n${args}`
  })
}
