// Only these public fields cross the browser boundary. Credentials and the service URL stay local.
export type MemoryDraft = {
  model: string
  effort: string
  source: string
  embedding: string
  reranker: string
  remote: boolean
}
export type MemoryConfig = {
  revision: string
  draft: MemoryDraft
  models: { id: string; efforts: string[] }[]
  providers: { name: string; ids: string[] }[]
  initialized: boolean
  legacy: boolean
}
export type MemoryOverview = {
  branch?: string
  owner?: string
  enabled: boolean
  auto: boolean
  configured: boolean
  model: string
  embeddings: string
  reranker: string
}
export type MemoryActivity = { id: string; status: string; operation_type: string }
export type MemoryBranch = {
  key: string
  branch: string
  documents: number
  pending: number
  deleted: boolean
  unfinished: boolean
  updated: string
}
export type MemoryIndex = {
  revision: string
  branches: MemoryBranch[]
  shared: number
}
export type MemoryDocument = {
  id: string
  inherited: boolean
  branch?: string
  file?: string
  head?: string
  source?: string
  updated?: string
}
export type MemoryAudit = {
  time: string
  branch: string
  event: {
    operation?: string
    scope?: string
    cleared?: number
    remaining?: number
    count?: number
    head?: string
    source?: string
    accepted?: boolean
    score?: number
    reason?: string
    documents?: string[]
  }
}
export type MemoryHit = { id: string; text: string; type?: string; scope: string }
export type MemoryAction = 'delete' | 'promote' | 'consolidate'
export type MemoryProblem =
  'model' | 'stale' | 'migration' | 'branch' | 'unavailable' | 'invalid' | 'notReady' | 'testFailed'
type Item = { revision: string; key: string }
export type MemoryRequests = {
  overview: object
  downloads: object
  config: object
  configure: { revision: string; draft: MemoryDraft; test: boolean }
  enable: { value: boolean }
  auto: { value: boolean }
  inventory: object
  details: Item
  document: Item & { id: string }
  perform: Item & { action: MemoryAction }
  activity: object
  audit: object
  dream: { shared: boolean }
  search: { query: string; scope: 'branch' | 'global' | 'visible' | 'all' }
}
export type MemoryResponses = {
  overview: MemoryOverview
  downloads: { model: string; size: number }[]
  config: MemoryConfig
  configure: boolean
  enable: boolean
  auto: boolean
  inventory: MemoryIndex
  details: { documents: MemoryDocument[]; audit: MemoryAudit[] }
  document: string
  perform: 'done' | 'skipped' | 'empty'
  activity: MemoryActivity[]
  audit: MemoryAudit[]
  dream: string
  search: MemoryHit[]
}
export type MemoryRequest = {
  [K in keyof MemoryRequests]: { kind: K; owner?: string } & MemoryRequests[K]
}[keyof MemoryRequests]
