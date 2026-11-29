// Synchronise le voyage partagé ouvert : à l'ouverture, après un changement,
// toutes les 30 secondes et au retour de la connexion.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CloudFailure, onSession, session, type CloudError } from './cloud.ts'
import { applyShared, merge, same, stable, toShared } from './shared.ts'
import { keepBase, readBase, syncOnce } from './sync.ts'
import type { Trip } from '../trips.ts'

export type SyncState =
  | { kind: 'off' }
  | { kind: 'syncing' }
  | { kind: 'done'; at: number }
  | { kind: 'error'; code: CloudError }

export function useSession() {
  const [value, setValue] = useState(session)
  useEffect(() => onSession(() => setValue(session())), [])
  return value
}

export function useSync(
  trip: Trip | undefined,
  changeTrip: (id: string, change: (trip: Trip) => Trip) => boolean,
) {
  const me = useSession()
  const [state, setState] = useState<SyncState>({ kind: 'off' })
  const latest = useRef(trip)
  latest.current = trip
  const running = useRef(false)
  const shareId = trip?.share?.id
  const ready = Boolean(shareId && me?.verified)

  const run = useCallback(async () => {
    const start = latest.current
    if (!start?.share || !session()?.verified || running.current) return
    const id = start.share.id
    running.current = true
    setState({ kind: 'syncing' })
    try {
      const base = readBase(id)
      const { content } = await syncOnce(id, start, base)
      const current = latest.current
      if (current?.id === start.id && current.share?.id === id) {
        let saved = true
        // Ce qui a été changé pendant l'échange est conservé.
        const next = merge(toShared(start), toShared(current), content)
        if (!same(next, toShared(current))) {
          saved = changeTrip(current.id, (t) => applyShared(t, merge(toShared(start), toShared(t), content)))
        }
        if (saved) keepBase(id, content)
        setState(saved ? { kind: 'done', at: Date.now() } : { kind: 'error', code: 'failed' })
      }
    } catch (error) {
      setState({ kind: 'error', code: error instanceof CloudFailure ? error.code : 'failed' })
    } finally {
      running.current = false
    }
  }, [changeTrip])

  useEffect(() => {
    if (!ready) {
      setState({ kind: 'off' })
      return
    }
    run()
    const timer = window.setInterval(() => document.visibilityState === 'visible' && run(), 30_000)
    const wake = () => document.visibilityState === 'visible' && run()
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [ready, shareId, run])

  // Un changement fait sur ce téléphone part quelques secondes après.
  const content = ready && trip ? stable(toShared(trip)) : ''
  useEffect(() => {
    if (!ready || !shareId) return
    const base = readBase(shareId)
    if (base && stable(base) === content) return
    const timer = window.setTimeout(run, 4000)
    return () => window.clearTimeout(timer)
  }, [content, ready, shareId, run])

  return { state, run }
}
