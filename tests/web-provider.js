// Serve the CLI's offline tool-call fixture over HTTP, so Next, Pi and the
// browser use their normal networking and streaming paths.
import { createServer } from 'node:http'
import { parentPort, workerData } from 'node:worker_threads'
process.env.LMTP_HOME = workerData
await import('./mock.js')
const server = createServer(async (req, res) => {
  try {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const response = await fetch('https://mock.invalid/v1/chat/completions', {
      method: 'POST',
      body: Buffer.concat(chunks),
    })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(await response.text())
  } catch (e) {
    res.writeHead(500)
    res.end(String(e))
  }
})
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port))
