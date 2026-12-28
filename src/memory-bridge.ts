import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { memoryCompletion, memoryEmbeddings } from './memory-model.js'

import { configureNetwork } from './network.js'

configureNetwork()
// The detached Hindsight worker can outlive the terminal that started it.
const { llm, embeddings } = JSON.parse(readFileSync('config.json', 'utf8'))
const token = randomBytes(32).toString('hex')
const server = createServer(async (req, res) => {
  const embed = req.url === '/v1/embeddings' && embeddings?.provider === 'openai' && embeddings.source
  if (
    req.method !== 'POST' ||
    (req.url !== '/v1/chat/completions' && !embed) ||
    req.headers.authorization !== 'Bearer ' + token
  ) {
    res.writeHead(403).end()
    return
  }
  try {
    let text = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      text += chunk
      if (text.length > 16000000) throw Error()
    }
    const reply = embed
      ? await memoryEmbeddings(resolve('../agent'), embeddings.source, embeddings.model, JSON.parse(text))
      : await memoryCompletion(resolve('../agent'), llm.model, llm.effort, JSON.parse(text))
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(reply))
  } catch {
    res.writeHead(502).end('Pi memory model request failed')
  }
})
process.stdin.on('end', () => process.exit(0)).resume()
server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address !== 'string') console.log(JSON.stringify({ port: address.port, token }))
})
