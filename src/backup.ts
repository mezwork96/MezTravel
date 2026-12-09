// Format de la copie de sécurité : les données, plus les PDF en texte (base64).
// Les copies faites avant les PDF restent lisibles.
import { parseData, type Data, type Trip } from './trips.ts'

export type StoredFile = { name: string; base64: string }
export type Backup = { data: Data; files: Record<string, StoredFile> }

// Tous les fichiers gardés à part : PDF des réservations et photos du journal.
export function attachments(trips: Trip[]): { id: string; name: string }[] {
  return trips.flatMap((trip) => [
    ...(trip.bookings ?? []).flatMap((b) => (b.file ? [b.file] : [])),
    ...(trip.photos ?? []).map((p) => ({ id: p.id, name: `${p.date}.jpg` })),
  ])
}

// Rappel : la copie manque (null) ou date de plus de `days` jours. Dates AAAA-MM-JJ.
export function backupState(last: string | null, now: string, days = 14): 'never' | 'old' | 'ok' {
  if (!last || !/^\d{4}-\d{2}-\d{2}$/.test(last)) return 'never'
  const age = (Date.parse(now) - Date.parse(last)) / 86_400_000
  return age > days ? 'old' : 'ok'
}

export const fileIds = (trips: Trip[]) => attachments(trips).map((file) => file.id)

export function writeBackup(backup: Backup): string {
  return JSON.stringify({ ...backup.data, files: backup.files })
}

export function readBackup(text: string): Backup | null {
  const parsed = parseData(text)
  if (!parsed) return null
  const files: Record<string, StoredFile> = {}
  const raw: unknown = (JSON.parse(text) as { files?: unknown }).files ?? {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  for (const [id, file] of Object.entries(raw as Record<string, Partial<StoredFile>>)) {
    if (typeof file?.name !== 'string' || typeof file.base64 !== 'string') return null
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) return null
    files[id] = { name: file.name, base64: file.base64 }
  }
  return { data: { version: 1, trips: parsed.trips }, files }
}

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  // Par morceaux : un gros fichier en un seul appel dépasserait les limites.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
