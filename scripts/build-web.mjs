import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const npm = (...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, '--prefix', 'web', ...args], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  })
if (!existsSync('web/node_modules/next/package.json')) npm('ci', '--include=dev')
npm('run', 'build')
