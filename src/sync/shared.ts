// Partie partagée d'un voyage et fusion des changements. Sans écran ni réseau.
// Restent sur le téléphone : le journal, les photos et les PDF des réservations.
import { parseData, type Booking, type Member, type Trip } from '../trips.ts'

const scalarKeys = [
  'name', 'destination', 'currency', 'country', 'preferences', 'stages', 'routeWishes', 'mustDo',
] as const
const listKeys = ['activities', 'items', 'bookings', 'todos', 'members', 'expenses'] as const

type ScalarKey = (typeof scalarKeys)[number]
type ListKey = (typeof listKeys)[number]

export type SharedContent = Pick<Trip, ScalarKey | ListKey | 'startDate' | 'endDate'>

const withoutFile = ({ file: _, ...booking }: Booking): Booking => booking

// Ne copie que les champs autorisés : rien d'autre ne peut partir en ligne ou en revenir.
export function toShared(trip: any): SharedContent {
  const result: any = { startDate: trip.startDate, endDate: trip.endDate }
  for (const key of [...scalarKeys, ...listKeys]) {
    if (trip[key] !== undefined) result[key] = trip[key]
  }
  if (Array.isArray(result.bookings)) result.bookings = result.bookings.map(withoutFile)
  return result
}

// Texte comparable : l'ordre des champs ne compte pas.
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

export const same = (a: unknown, b: unknown) => stable(a) === stable(b)

// Un contenu reçu vient d'une autre personne : il est vérifié comme un fichier importé.
export function parseShared(text: string): SharedContent | null {
  try {
    const content = toShared(JSON.parse(text))
    // Listes absentes : elles sont vides.
    const trip = {
      ...content,
      activities: content.activities ?? [],
      items: content.items ?? [],
      id: 'shared',
      updatedAt: 'x',
    }
    return parseData(JSON.stringify({ version: 1, trips: [trip] })) ? toShared(trip) : null
  } catch {
    return null
  }
}

type Element = { id: string }

// Fusion à trois : « base » est le dernier état commun connu.
// Un élément modifié des deux côtés garde la version de ce téléphone ;
// une modification l'emporte sur une suppression, pour ne rien perdre.
function mergeList<T extends Element>(base: T[] = [], local: T[] = [], remote: T[] = []): T[] {
  const index = (list: T[]) => new Map(list.map((e) => [e.id, e]))
  const [b, l, r] = [index(base), index(local), index(remote)]
  const ids = [...new Set([...remote, ...local].map((e) => e.id))]
  const result: T[] = []
  for (const id of ids) {
    const [before, mine, theirs] = [b.get(id), l.get(id), r.get(id)]
    let picked = same(mine, before) ? theirs : mine
    if (!mine && theirs && !same(theirs, before)) picked = theirs
    if (!theirs && mine && !same(mine, before)) picked = mine
    if (picked) result.push(picked)
  }
  return result
}

export function merge(
  base: SharedContent | null,
  local: SharedContent,
  remote: SharedContent,
): SharedContent {
  const choose = <T>(before: T, mine: T, theirs: T): T => {
    if (same(mine, theirs)) return mine
    // Sans état commun, la version en ligne sert de référence.
    if (!base) return theirs ?? mine
    return same(mine, before) ? theirs : mine
  }
  const result: any = {}
  // Les deux dates vont ensemble, pour ne jamais finir avant d'avoir commencé.
  const dates = (c: SharedContent | null) => c && { startDate: c.startDate, endDate: c.endDate }
  Object.assign(result, choose(dates(base), dates(local), dates(remote)))
  for (const key of scalarKeys) {
    const value = choose<unknown>(base?.[key], local[key], remote[key])
    if (value !== undefined) result[key] = value
  }
  for (const key of listKeys) {
    const list = mergeList<Element>(base?.[key], local[key], remote[key])
    if (list.length || local[key] || remote[key]) result[key] = list
  }
  // Une dépense ne doit jamais citer une personne disparue pendant la fusion.
  const present = new Set((result.members ?? []).map((m: Member) => m.id))
  const known = [...(local.members ?? []), ...(remote.members ?? []), ...(base?.members ?? [])]
  for (const expense of result.expenses ?? []) {
    for (const id of [expense.payerId, ...expense.shares.map((s: any) => s.memberId)]) {
      const member = known.find((m) => m.id === id)
      if (!present.has(id) && member) {
        result.members = [...(result.members ?? []), member]
        present.add(id)
      }
    }
  }
  if (result.expenses?.length && !result.currency) {
    result.currency = local.currency ?? remote.currency ?? base?.currency
  }
  return result
}

// Met le contenu partagé dans le voyage du téléphone, sans toucher à ce qui est privé.
export function applyShared(trip: Trip, content: SharedContent): Trip {
  const files = new Map((trip.bookings ?? []).map((b) => [b.id, b.file]))
  const next: any = { ...trip }
  for (const key of [...scalarKeys, ...listKeys]) delete next[key]
  Object.assign(next, content)
  if (content.bookings) {
    next.bookings = content.bookings.map((b) => {
      const file = files.get(b.id)
      return file ? { ...b, file } : b
    })
  }
  next.activities ??= []
  next.items ??= []
  return next
}
