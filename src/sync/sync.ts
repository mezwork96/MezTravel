// Une synchronisation : lire en ligne, fusionner, écrire si ce téléphone a du nouveau.
import { readCache, writeCache } from '../cache.ts'
import { CloudFailure, getShared, saveShared, type SharedTrip } from './cloud.ts'
import { merge, same, toShared, type SharedContent } from './shared.ts'
import type { Trip } from '../trips.ts'

const baseKey = (id: string) => `meztravel.sync.${id}`
export const readBase = (id: string) => readCache<SharedContent>(baseKey(id))
export const keepBase = (id: string, content: SharedContent | null) =>
  writeCache(baseKey(id), content)

type Online = { get: typeof getShared; save: typeof saveShared }

export async function syncOnce(
  shareId: string,
  local: Trip,
  base: SharedContent | null,
  online: Online = { get: getShared, save: saveShared },
): Promise<{ content: SharedContent; remote: SharedTrip }> {
  // Quelques essais : quelqu'un peut écrire entre la lecture et l'écriture.
  for (let attempt = 0; ; attempt++) {
    const remote = await online.get(shareId)
    const content = merge(base, toShared(local), remote.content)
    if (same(content, remote.content)) return { content, remote }
    try {
      return { content, remote: await online.save(remote, { content }) }
    } catch (error) {
      if (!(error instanceof CloudFailure && error.code === 'conflict') || attempt >= 2) throw error
    }
  }
}
