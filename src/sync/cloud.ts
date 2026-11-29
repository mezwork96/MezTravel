// Accès et voyages partagés avec Firebase, par ses interfaces web officielles :
// https://firebase.google.com/docs/reference/rest/auth
// https://firebase.google.com/docs/firestore/use-rest-api
// Aucune bibliothèque à ajouter. La protection vient des règles (firestore.rules) :
// ce code n'est pas une barrière de sécurité.
import { readCache, writeCache } from '../cache.ts'
import { firebaseConfig } from '../firebaseConfig.ts'
import { parseShared, type SharedContent } from './shared.ts'

const sessionKey = 'meztravel.session'
const auth = 'https://identitytoolkit.googleapis.com/v1/accounts'
const database = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`
export const maxInvited = 20
export const maxContent = 900_000

export type Session = {
  uid: string
  email: string
  verified: boolean
  idToken: string
  refreshToken: string
  expiresAt: number
}

export type CloudError =
  | 'offline' | 'wrongLogin' | 'emailUsed' | 'weakPassword' | 'badEmail' | 'tooMany'
  | 'signedOut' | 'noAccess' | 'conflict' | 'tooBig' | 'invalidContent' | 'failed'

export class CloudFailure extends Error {
  code: CloudError
  constructor(code: CloudError) {
    super(code)
    this.code = code
  }
}

export function authError(message: string): CloudError {
  const code = message.split(/[ :]/)[0]
  if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND'].includes(code)) {
    return 'wrongLogin'
  }
  if (code === 'EMAIL_EXISTS') return 'emailUsed'
  if (code === 'WEAK_PASSWORD' || code === 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS') {
    return 'weakPassword'
  }
  if (code === 'INVALID_EMAIL') return 'badEmail'
  if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER') return 'tooMany'
  if (['TOKEN_EXPIRED', 'INVALID_REFRESH_TOKEN', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_ID_TOKEN'].includes(code)) {
    return 'signedOut'
  }
  return 'failed'
}

async function call(url: string, options: RequestInit): Promise<{ status: number; body: any }> {
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) })
    return { status: response.status, body: await response.json().catch(() => null) }
  } catch {
    throw new CloudFailure('offline')
  }
}

async function authCall(action: string, data: object): Promise<any> {
  const { status, body } = await call(`${auth}:${action}?key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (status !== 200) throw new CloudFailure(authError(String(body?.error?.message ?? '')))
  return body
}

// --- Session ---------------------------------------------------------------

const listeners = new Set<() => void>()
export function onSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const session = (): Session | null => readCache<Session>(sessionKey)

function keep(next: Session | null) {
  writeCache(sessionKey, next)
  for (const listener of listeners) listener()
}

export const signOut = () => keep(null)

const expiry = (seconds: unknown) => Date.now() + (Number(seconds) || 3600) * 1000

async function isVerified(idToken: string): Promise<boolean> {
  const body = await authCall('lookup', { idToken })
  return body.users?.[0]?.emailVerified === true
}

export async function signIn(email: string, password: string): Promise<Session> {
  const body = await authCall('signInWithPassword', { email, password, returnSecureToken: true })
  const next = {
    uid: body.localId,
    email: String(body.email).toLowerCase(),
    verified: await isVerified(body.idToken),
    idToken: body.idToken,
    refreshToken: body.refreshToken,
    expiresAt: expiry(body.expiresIn),
  }
  keep(next)
  return next
}

export const sendVerification = async (language: string) => {
  const idToken = await token()
  await sendMail({ requestType: 'VERIFY_EMAIL', idToken }, language)
}

export const sendPasswordReset = (email: string, language: string) =>
  sendMail({ requestType: 'PASSWORD_RESET', email }, language)

async function sendMail(data: object, language: string) {
  const { status, body } = await call(`${auth}:sendOobCode?key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Firebase-Locale': language },
    body: JSON.stringify(data),
  })
  if (status !== 200) throw new CloudFailure(authError(String(body?.error?.message ?? '')))
}

export async function signUp(email: string, password: string, language: string) {
  await authCall('signUp', { email, password, returnSecureToken: true })
  await signIn(email, password)
  await sendVerification(language)
}

async function refresh(current: Session): Promise<Session> {
  const { status, body } = await call(
    `https://securetoken.googleapis.com/v1/token?key=${firebaseConfig.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: current.refreshToken }),
    },
  )
  if (status !== 200) {
    const code = authError(String(body?.error?.message ?? ''))
    if (code === 'signedOut') signOut()
    throw new CloudFailure(code)
  }
  const next = {
    ...current,
    idToken: body.id_token,
    refreshToken: body.refresh_token,
    expiresAt: expiry(body.expires_in),
  }
  keep(next)
  return next
}

async function token(): Promise<string> {
  const current = session()
  if (!current) throw new CloudFailure('signedOut')
  if (Date.now() < current.expiresAt - 60_000) return current.idToken
  return (await refresh(current)).idToken
}

// Après le clic sur le lien reçu : un nouveau jeton doit contenir la confirmation.
export async function checkVerified(): Promise<boolean> {
  const verified = await isVerified(await token())
  if (verified) {
    const fresh = await refresh(session()!)
    keep({ ...fresh, verified: true })
  }
  return verified
}

// --- Voyages partagés ------------------------------------------------------

export type SharedTrip = {
  id: string
  owner: string
  invited: string[]
  version: number
  content: SharedContent
  updateTime: string
}

const text = (value: string) => ({ stringValue: value })
const list = (values: string[]) => ({ arrayValue: { values: values.map(text) } })

export function readDocument(document: any): SharedTrip {
  const fields = document?.fields ?? {}
  const content = parseShared(String(fields.content?.stringValue ?? ''))
  if (!content) throw new CloudFailure('invalidContent')
  return {
    id: String(document.name).split('/').pop()!,
    owner: String(fields.owner?.stringValue ?? ''),
    invited: (fields.invited?.arrayValue?.values ?? []).map((v: any) => String(v.stringValue)),
    version: Number(fields.version?.integerValue ?? 0),
    content,
    updateTime: String(document.updateTime ?? ''),
  }
}

export function toFields(owner: string, invited: string[], version: number, content: SharedContent, by: string) {
  const json = JSON.stringify(content)
  if (new TextEncoder().encode(json).length > maxContent) throw new CloudFailure('tooBig')
  return {
    owner: text(owner),
    invited: list(invited),
    version: { integerValue: String(version) },
    content: text(json),
    updatedBy: text(by),
  }
}

async function store(path: string, options: RequestInit = {}): Promise<any> {
  const { status, body } = await call(`${database}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
  })
  if (status === 200) return body
  const reason = String(body?.error?.status ?? '')
  if (reason === 'FAILED_PRECONDITION' || reason === 'ABORTED' || status === 409) {
    throw new CloudFailure('conflict')
  }
  if (status === 401) throw new CloudFailure('signedOut')
  if (status === 403 || status === 404) throw new CloudFailure('noAccess')
  throw new CloudFailure('failed')
}

export async function createShared(id: string, content: SharedContent): Promise<SharedTrip> {
  const me = session()
  if (!me) throw new CloudFailure('signedOut')
  const fields = toFields(me.uid, [], 1, content, me.uid)
  return readDocument(
    await store(`/trips?documentId=${encodeURIComponent(id)}`, {
      method: 'POST',
      body: JSON.stringify({ fields }),
    }),
  )
}

export const getShared = async (id: string) =>
  readDocument(await store(`/trips/${encodeURIComponent(id)}`))

// L'écriture échoue si quelqu'un a modifié le voyage depuis sa lecture.
export async function saveShared(
  known: SharedTrip,
  changes: { content?: SharedContent; invited?: string[] },
): Promise<SharedTrip> {
  const me = session()
  if (!me) throw new CloudFailure('signedOut')
  const fields = toFields(
    known.owner,
    changes.invited ?? known.invited,
    known.version + 1,
    changes.content ?? known.content,
    me.uid,
  )
  const query = `?currentDocument.updateTime=${encodeURIComponent(known.updateTime)}`
  return readDocument(
    await store(`/trips/${encodeURIComponent(known.id)}${query}`, {
      method: 'PATCH',
      body: JSON.stringify({ fields }),
    }),
  )
}

export const deleteShared = async (id: string) => {
  await store(`/trips/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// Les voyages que j'ai mis en ligne et ceux auxquels je suis invité.
export async function myShared(): Promise<SharedTrip[]> {
  const me = session()
  if (!me) throw new CloudFailure('signedOut')
  const query = (field: string, op: string, value: string) =>
    store(':runQuery', {
      method: 'POST',
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'trips' }],
          where: { fieldFilter: { field: { fieldPath: field }, op, value: text(value) } },
          limit: 50,
        },
      }),
    })
  const answers = await Promise.all([
    query('owner', 'EQUAL', me.uid),
    query('invited', 'ARRAY_CONTAINS', me.email),
  ])
  const found = new Map<string, SharedTrip>()
  for (const row of answers.flat()) {
    if (!row?.document) continue
    try {
      const trip = readDocument(row.document)
      found.set(trip.id, trip)
    } catch {
      // Un voyage illisible n'empêche pas de voir les autres.
    }
  }
  return [...found.values()]
}

export const cleanEmail = (value: string) => value.trim().toLowerCase()
export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
