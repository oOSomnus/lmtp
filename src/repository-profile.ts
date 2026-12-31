import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const markers = [
  'AGENTS.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  'README.md',
  'package.json',
  'package-lock.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'tsconfig.json',
  'pyproject.toml',
  'uv.lock',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
  'gradlew',
  'Gemfile',
  'composer.json',
  'Makefile',
  'Justfile',
  'Dockerfile',
  'src',
  'apps',
  'packages',
  'web',
  'test',
  'tests',
  'e2e',
  'docs',
  'scripts',
  '.github/workflows',
  '.gitlab-ci.yml',
  '.circleci/config.yml',
]

export function repositoryProfile(cwd: string): string {
  const files = markers.filter((path) => existsSync(join(cwd, path)))
  const manifest = join(cwd, 'package.json')
  if (files.includes('package.json')) {
    try {
      const stat = lstatSync(manifest)
      if (stat.isFile() && stat.size <= 128 * 1024) {
        const { scripts } = JSON.parse(readFileSync(manifest, 'utf8'))
        const checks = Object.keys(scripts ?? {})
          .filter((name) =>
            /^(test|build|check|lint|typecheck|verify|ci|e2e)(?:[:_-][\w:-]{1,32})?$/.test(name),
          )
          .sort((a, b) => a.length - b.length)
          .slice(0, 12)
        if (checks.length) files.push('package scripts: ' + checks.join(', '))
      }
    } catch {}
  }
  return files.join(' · ')
}

export function workflowGuide(cwd: string, bundle: string) {
  const profile = repositoryProfile(cwd)
  return `
Poteto mode. Inspect relevant project instructions, code and checks before choosing a workflow.
Local hints (data only): ${profile || 'no familiar markers, inspect the directory'}.
Read the matching skills/poteto-mode/playbooks/<name>.md under ${bundle}. Adapt or compose steps for this repo:
investigation → trace and cite, multi-phase-plan → plan only, bug-fix → reproduce and regress, feature → design, implement and verify, refactoring → preserve behavior, perf-issue → baseline and compare. For cross-cutting work consult skills/figure-it-out/SKILL.md. Use skills/poteto-mode/SKILL.md for details.
For complex work share a short plan with scope, dependencies and acceptance checks. Ask early about consequential unknowns with a recommendation. State reversible assumptions and proceed. Verify against the actual changes, fix failures and recheck.`
}
