type Dated = { created?: number; updated: number }
export const createdAt = (job: Dated) => job.created ?? job.updated
export function jobGroups<T extends Dated>(jobs: T[], now = new Date()) {
  const today = new Date(now).setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const groups: T[][] = [[], [], []]
  for (const job of jobs) {
    const time = createdAt(job)
    groups[time >= today ? 0 : time >= yesterday.getTime() ? 1 : 2].push(job)
  }
  return groups.map((rows) => rows.sort((a, b) => createdAt(b) - createdAt(a)))
}
