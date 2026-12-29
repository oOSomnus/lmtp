import type { InlineExtension } from '@earendil-works/pi-coding-agent'
interface Runtime {
  resources(
    cwd: string,
    trusted: (target: string) => boolean,
  ): Promise<{ state: string; skills: string[]; factories: InlineExtension[] }>
  dispatch(session: string, name: string, input: unknown): Promise<unknown>
}
export async function runtime(): Promise<Runtime> {
  const url = process.env.LMTP_WEB_MODULE
  if (!url) throw Error('Start with lmtp web')
  return import(/* webpackIgnore: true */ url)
}
