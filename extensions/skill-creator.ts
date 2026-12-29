import { readFileSync } from 'node:fs'
import { Type } from 'typebox'
import { stripFrontmatter, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { result } from '../src/common.js'
import { skillCommands } from '../src/skill-commands.js'
import { inventory, checkSkill, saveSkill } from '../src/skills.js'

export function skillCreator(pi: ExtensionAPI, state = process.env.LMTP_WORKSPACE!) {
  const common = { name: Type.String(), global: Type.Optional(Type.Boolean()) }
  const created = new Map<string, string>()
  skillCommands(
    pi,
    'Skill Creator',
    new Map([['create-skill', 'create-skill']]),
    async (_, __, args) =>
      'Create or maintain a reusable lmtp skill with save_skill. Use workspace scope unless explicitly asked for global. Choose a lowercase kebab-case name. Supply SKILL.md with YAML name and description, triggers, concise instructions and relative links to companion files. For updates read the existing skill and pass its check_skill revision. Preserve user edits. Test a representative case and report how to invoke it with /skill:<name>. Keep all artifacts under ' +
      state +
      '.\n' +
      args,
  )
  pi.registerTool({
    name: 'check_skill',
    label: 'Check skill',
    description: 'Validate a user skill and return its revision and directory.',
    parameters: Type.Object(common),
    async execute(_, p) {
      return result(JSON.stringify(checkSkill(p.name, p.global, state)))
    },
  })
  pi.registerTool({
    name: 'save_skill',
    label: 'Save skill',
    description:
      'Save SKILL.md content and optional scripts/, references/ or assets/ text files. Use the current revision only for requested updates. global defaults to false.',
    parameters: Type.Object({
      ...common,
      content: Type.String(),
      revision: Type.Optional(Type.String()),
      files: Type.Optional(Type.Array(Type.Object({ path: Type.String(), content: Type.String() }))),
    }),
    async execute(_, p) {
      const info = saveSkill(p, state)
      created.set(p.name, info.path + '/SKILL.md')
      return result(JSON.stringify(info))
    },
  })
  pi.registerCommand('skills-list', {
    description: 'List user skills',
    async handler(_, ctx) {
      ctx.ui.notify(
        inventory(state)
          .map((s) => s.scope + ' · ' + s.name + ' · ' + s.filePath)
          .join('\n') || 'No user skills',
      )
    },
  })
  pi.registerCommand('skill-check', {
    description: 'Validate a skill by name [--global]',
    async handler(args, ctx) {
      const [name, scope] = args.trim().split(/\s+/)
      ctx.ui.notify(JSON.stringify(checkSkill(name, scope === '--global', state)))
    },
  })
  // Pi rebuilds its menu on reload. Make new names callable in this session immediately.
  pi.on('input', (event) => {
    const m = /^\/skill:([a-z0-9-]+)(?:\s+|$)/.exec(event.text)
    const file = m && created.get(m[1])
    if (m && file)
      return {
        action: 'transform',
        text: `<skill name="${m[1]}" location="${file}">\n${stripFrontmatter(readFileSync(file, 'utf8'))}\n</skill>\n${event.text.slice(m[0].length)}`,
      }
  })
}
