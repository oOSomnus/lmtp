import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { dir, root } from './home.js'
import { repositoryId } from './worktrees.js'
import { revision, installResource } from './resources.js'
export const bundle = join(root, 'pstack', revision + '-lmtp2')
const skills = [
  'architect',
  'arena',
  'automate-me',
  'benchmark-checklist',
  'blast-radius',
  'bro',
  'correct',
  'create-formal-verification-skill',
  'create-verification-skill',
  'figure-it-out',
  'how',
  'in-your-own-words',
  'interrogate',
  'ketchup-video',
  'ketchup',
  'maintain-formal-verification-skill',
  'maintain-verification-skill',
  'make-bot-ui',
  'no-comments',
  'no-prose',
  'poteto-help',
  'poteto-mode',
  'principle-attack-the-premise',
  'principle-boundary-discipline',
  'principle-build-the-lever',
  'principle-encode-lessons-in-structure',
  'principle-exhaust-the-design-space',
  'principle-experience-first',
  'principle-explain-the-number',
  'principle-fix-root-causes',
  'principle-foundational-thinking',
  'principle-guard-the-context-window',
  'principle-laziness-protocol',
  'principle-make-operations-idempotent',
  'principle-migrate-callers-then-delete-legacy-apis',
  'principle-minimize-reader-load',
  'principle-model-the-domain',
  'principle-never-block-on-the-human',
  'principle-outcome-oriented-execution',
  'principle-prove-it-works',
  'principle-redesign-from-first-principles',
  'principle-separate-before-serializing-shared-state',
  'principle-sequence-verifiable-units',
  'principle-subtract-before-you-add',
  'principle-test-behavior-not-implementation',
  'principle-type-system-discipline',
  'recall',
  'reflect',
  'reframe',
  'setup-pstack',
  'sharpen',
  'show-me-your-work',
  'statechart',
  'swarm',
  'tdd',
  'teach',
  'technical-writing',
  'typescript-best-practices',
  'unslop',
  'why',
]
const benny = ['setup-benny', 'triage-issue-reports', 'reproduce-and-fix-issues']
export const commands = new Map([
  ...skills.map((name) => [name, join('skills', name, 'SKILL.md')] as const),
  ...benny.map((name) => [name, join('automations/benny/skills', name, 'SKILL.md')] as const),
  ...['poteto-agent', 'comment-sicko'].map((name) => [name, join('agents', name + '.md')] as const),
])

export function workspace(cwd: string) {
  const id = repositoryId(cwd)
  const state = dir('workspaces', id)
  const old = join(root, 'pstack', 'workspaces', id, 'skills')
  const dest = dir('workspaces', id, 'skills')
  if (existsSync(old))
    for (const name of readdirSync(old)) {
      if (!existsSync(join(dest, name))) renameSync(join(old, name), join(dest, name))
    }
  return state
}

function adapt(file: string, text: string) {
  if (file === 'skills/setup-pstack/SKILL.md')
    text = text.replace(
      /# Setup pstack[\s\S]*?(?=### 7\.)/,
      '# Setup pstack in lmtp\n\nExplain how to choose the model, effort and concurrency under /settings → Subagents. Configure role overrides under Role overrides. Use the configured model or inherit the parent. Never write Cursor model rules.\n\n',
    )
  if (file === 'automations/benny/skills/setup-benny/SKILL.md')
    text = text
      .replace(
        /# Set up Benny[\s\S]*?(?=## 2\.)/,
        '# Set up Benny in lmtp\n\nUse the bundled templates and operational skills in place. Save new configuration under $LMTP_PSTACK/benny. Prepare local prompts for manual use. Do not install a project plugin, commit files or schedule anything.\n\n',
      )
      .replace(
        /^Prefer committed,.+$/m,
        'Keep configuration under $LMTP_PSTACK/benny. Never store secrets in prompts or configuration.',
      )
      .replace(
        /^Use stable repository-relative paths.+$/m,
        'Refer to the bundled operational files by absolute path.',
      )
      .replace(
        /## 7\. Prepare the live automations[\s\S]*?(?=## 8\.)/,
        '## 7. Prepare local prompts\n\nAdapt both bundled templates under $LMTP_PSTACK/benny. Run /triage-issue-reports and /reproduce-and-fix-issues manually with authorized integrations.\n\n',
      )
  if (file === 'skills/poteto-mode/playbooks/authoring-a-skill.md')
    text = text
      .replace(/^1\. .+$/m, '1. Write $LMTP_PSTACK/skills/<name>/SKILL.md with YAML frontmatter.')
      .replace(/^4\. .+$/m, '4. Check discovery with /reload. Keep the skill outside version control.')
  return text
    .replace(
      /## Autonomy[\s\S]*?(?=\*\*No is an acceptable answer)/,
      '## Autonomy\n\nProceed with reversible local work within the user’s scope. Respect all permission boundaries.\n\n',
    )
    .replace(
      /\*\*Defaults for every `Task` call[\s\S]*?(?=You own every subagent)/,
      'Use spawn_agent with a prompt and file pointers. lmtp runs agents in the background with the configured Subagents model and effort.\n\n',
    )
    .replace(/~?\/?\.cursor\/skills\//g, '$LMTP_PSTACK/skills/')
    .replaceAll('.cursor/automations/', '$LMTP_PSTACK_BUNDLE/automations/')
    .replaceAll('.cursor/benny/', '$LMTP_PSTACK/benny/')
    .replaceAll('.cursor/settings.json', '$LMTP_PSTACK/settings.json')
    .replaceAll(
      'in the project (or `$LMTP_PSTACK/skills/<handle>-mode/` if the user prefers a personal skill)',
      'under the global workspace directory',
    )
    .replaceAll('project-local', 'workspace-specific')
    .replaceAll(
      'a workspace-specific skill with frontmatter',
      'a skill at $LMTP_PSTACK/skills/<name>/SKILL.md with frontmatter',
    )
    .replaceAll('a project skill that runs', 'a skill under $LMTP_PSTACK/skills that runs')
    .replaceAll('/tmp/', '$LMTP_PSTACK/tmp/')
    .replace(
      /Transcripts live at .+/,
      'Read Pi session JSONL for this workspace from the session directory in the lmtp instructions.',
    )
    .replace(
      /By default the log is a working artifact[\s\S]*?(?=## Rules)/,
      'Keep logs under $LMTP_PSTACK/trails/<task>.tsv, outside git.\n\n',
    )
}

export async function install() {
  dir('pstack')
  return installResource('pstack', bundle, [''], (tree) => {
    for (const path of commands.values())
      if (!existsSync(join(tree, path))) throw Error('Missing pstack resource ' + path)
    const audit = join(tree, 'skills/poteto-mode/scripts/worktree-audit.sh')
    writeFileSync(
      audit,
      readFileSync(audit, 'utf8').replace(/^transcripts=.+$/m, 'transcripts="${LMTP_PSTACK_SESSIONS:-}"'),
    )
    for (const name of readdirSync(tree, { recursive: true, encoding: 'utf8' })) {
      if (!name.endsWith('.md') || name.startsWith('docs/') || name.includes('/scripts/')) continue
      const file = join(tree, name)
      const text = readFileSync(file, 'utf8')
      const next = adapt(name, text)
      if (next !== text) writeFileSync(file, next)
    }
  })
}
