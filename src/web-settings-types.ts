// Only serializable, public fields cross the browser boundary. A saved key is write-only.
export type PluginKey = 'askUser' | 'loop' | 'teamKit' | 'pstack' | 'skillCreator'
type Threshold = { type: 'percent' | 'tokens'; value: number }
type AgentOptions = { model?: string; effort?: string; isolation?: string }
export type NativeSettingsData = {
  loaded: Record<PluginKey, boolean>
  plugins: Record<PluginKey, boolean>
  restart: string[]
  gortex: boolean
  search: {
    enabled: boolean
    model: string
    effort: string
    engine: string
    searxngUrl: string
    hasKey: boolean
  }
  agents: Required<AgentOptions> & {
    max: number
    enabled: boolean
    autoCleanup: boolean
    showTasks: boolean
    roles: Record<string, AgentOptions>
    overridden: string[]
  }
  compaction: string
  compression: { default: Threshold; models: Record<string, Threshold> }
  running: { engine: string; threshold: Threshold }
  models: Record<string, string[]>
  main: string
  effort: string
  result?: {
    source?: string
    fallback?: boolean
    empty?: boolean
    version?: string
    service?: string
    repositories?: string[]
  }
}
