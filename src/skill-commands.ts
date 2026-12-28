import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'

export function skillCommands(
  pi: ExtensionAPI,
  label: string,
  commands: Map<string, string>,
  expand: (name: string, path: string, args: string, ctx: ExtensionContext) => Promise<string>,
) {
  // Print mode exits when a command returns. Expand in the original run there.
  pi.on('input', async (event, ctx) => {
    const match = /^\/(?:skill:)?([a-z0-9-]+)(?:\s+|$)/.exec(event.text)
    if (!match) return
    const path = commands.get(match[1])
    if (!path) return
    try {
      return {
        action: 'transform',
        text: await expand(match[1], path, event.text.slice(match[0].length), ctx),
      }
    } catch (e) {
      ctx.ui.notify(String(e), 'error')
      if (!ctx.hasUI) console.error(String(e))
      return { action: 'handled' }
    }
  })
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.argv.some((a) => ['-p', '--print', '--mode'].includes(a))
  )
    return
  for (const [name, path] of commands) {
    pi.registerCommand(name, {
      description: label + ' · ' + name.replaceAll('-', ' '),
      async handler(args, ctx) {
        pi.sendUserMessage(await expand(name, path, args, ctx), {
          deliverAs: 'followUp',
          expandPromptTemplates: false,
        })
      },
    })
  }
}
