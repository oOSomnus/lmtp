// Launch a private browser and capture a loopback page with no project dependencies.
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
const [, , address, binary = 'chromium'] = process.argv
if (!process.env.LMTP_WORKSPACE || !address)
  throw Error('Usage inside lmtp: node control-ui.mjs http://127.0.0.1:PORT [chromium-path]')
const url = new URL(address)
if (
  !['http:', 'https:'].includes(url.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  url.username ||
  url.password
)
  throw Error('Use a local development URL')
const root = join(process.env.LMTP_WORKSPACE, 'artifacts', 'ui')
mkdirSync(root, { recursive: true })
const output = mkdtempSync(join(root, 'run-')),
  profile = join(output, 'profile')
const proc = spawn(
  binary,
  [
    '--headless',
    '--disable-background-networking',
    '--no-first-run',
    '--no-proxy-server',
    '--user-data-dir=' + profile,
    '--remote-debugging-port=0',
    'about:blank',
  ],
  { cwd: output, stdio: 'ignore' },
)
let socket
try {
  await once(proc, 'spawn')
  let port
  for (let i = 0; i < 100 && !port; i++) {
    if (proc.exitCode !== null || proc.signalCode)
      throw Error('Chromium exited. Check browser dependencies and sandbox support.')
    await delay(100)
    try {
      port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
    } catch {}
  }
  if (!port) throw Error('No DevTools port')
  const targets = await (
    await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(5000) })
  ).json()
  socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
  let seq = 0
  function receive(match) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.removeEventListener('message', listen)
        reject(Error('CDP timed out'))
      }, 15000)
      function listen(event) {
        const data = JSON.parse(event.data)
        if (!match(data)) return
        clearTimeout(timer)
        socket.removeEventListener('message', listen)
        if (data.error) reject(Error(data.error.message))
        else resolve(data.result)
      }
      socket.addEventListener('message', listen)
    })
  }
  function call(method, params = {}) {
    const id = ++seq
    const response = receive((m) => m.id === id)
    socket.send(JSON.stringify({ id, method, params }))
    return response
  }
  await call('Page.enable')
  const [navigation] = await Promise.all([
    call('Page.navigate', { url: url.href }),
    receive((m) => m.method === 'Page.loadEventFired'),
  ])
  if (navigation.errorText) throw Error(navigation.errorText)
  const tree = await call('Accessibility.getFullAXTree')
  writeFileSync(join(output, 'snapshot.json'), JSON.stringify(tree))
  const shot = await call('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(output, 'page.png'), Buffer.from(shot.data, 'base64'))
  console.log(output)
} finally {
  socket?.close()
  if (proc.pid && proc.exitCode === null && !proc.signalCode) {
    const exited = once(proc, 'exit')
    proc.kill()
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 3000)
    await exited
    clearTimeout(timeout)
  }
  rmSync(profile, { recursive: true, force: true })
}
