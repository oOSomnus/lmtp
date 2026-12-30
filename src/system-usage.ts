import { cpus, freemem, totalmem } from 'node:os'
import { readFileSync } from 'node:fs'

function ticks() {
  let idle = 0,
    total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    for (const value of Object.values(times)) total += value
  }
  return { idle, total, at: Date.now() }
}

let previous = ticks()
let cpu: number | undefined

export function systemUsage() {
  const now = ticks()
  const elapsed = now.total - previous.total
  if (now.at - previous.at >= 1000 && elapsed > 0) {
    cpu = Math.round(100 * (1 - (now.idle - previous.idle) / elapsed))
    previous = now
  }
  const total = totalmem()
  let available = freemem(),
    swap: number | undefined
  if (process.platform === 'linux') {
    try {
      const info = readFileSync('/proc/meminfo', 'utf8')
      const memory = linuxMemory(info)
      available = memory.available ?? available
      swap = memory.swap
    } catch {
      // procfs may be unavailable inside a container.
    }
  }
  return { cpu, total, available, swap }
}

export function linuxMemory(info: string) {
  const bytes = (key: string) => {
    const value = Number(info.match(new RegExp('^' + key + ': +([0-9]+) +kB$', 'm'))?.[1]) * 1024
    return Number.isFinite(value) ? value : undefined
  }
  const size = bytes('SwapTotal')
  const free = bytes('SwapFree')
  return {
    available: bytes('MemAvailable'),
    swap: size && free !== undefined && free <= size ? size - free : undefined,
  }
}
