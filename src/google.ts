// Option « Google » de la traduction par appareil photo : Cloud Vision (lecture de
// l'image) et Cloud Translation (traduction), avec une clé saisie par l'utilisateur.
// La clé reste sur le téléphone (localStorage) : jamais dans le code ni dans une URL.
import { decodeEntities } from './translate.ts'

const keyName = 'meztravel.googleKey'

export function getKey(): string {
  try {
    return localStorage.getItem(keyName) ?? ''
  } catch {
    return ''
  }
}

export function setKey(key: string): boolean {
  try {
    if (key) localStorage.setItem(keyName, key)
    else localStorage.removeItem(keyName)
    return true
  } catch {
    return false
  }
}

// Une clé d'API Google : lettres, chiffres, tiret et soulignement (39 signes en pratique).
export const looksLikeKey = (text: string) => /^[A-Za-z0-9_-]{20,100}$/.test(text)

export type GoogleKind = 'key' | 'quota' | 'failed'

export class GoogleFailure extends Error {
  kind: GoogleKind
  constructor(kind: GoogleKind) {
    super(kind)
    this.kind = kind
  }
}

type Fetcher = typeof fetch

// 400/401/403 : clé refusée, service non activé ou facturation absente ; 429 : quota.
export function failureKind(status: number): GoogleKind {
  if (status === 429) return 'quota'
  return [400, 401, 403].includes(status) ? 'key' : 'failed'
}

async function call(url: string, key: string, body: unknown, fetcher: Fetcher): Promise<any> {
  let response: Response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new GoogleFailure('failed')
  }
  if (!response.ok) throw new GoogleFailure(failureKind(response.status))
  try {
    return await response.json()
  } catch {
    throw new GoogleFailure('failed')
  }
}

// L'image part en JPEG (base64) ; le texte lu revient tel quel.
export async function googleRead(jpegBase64: string, key: string, fetcher: Fetcher = fetch): Promise<string> {
  const data = await call(
    'https://vision.googleapis.com/v1/images:annotate',
    key,
    { requests: [{ image: { content: jpegBase64 }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] }] },
    fetcher,
  )
  const answer = data?.responses?.[0]
  if (answer?.error) throw new GoogleFailure(failureKind(Number(answer.error.code)))
  const text = answer?.fullTextAnnotation?.text
  return typeof text === 'string' ? text : ''
}

export async function googleTranslate(
  text: string,
  from: string,
  to: string,
  key: string,
  fetcher: Fetcher = fetch,
): Promise<string> {
  const data = await call(
    'https://translation.googleapis.com/language/translate/v2',
    key,
    { q: text, source: from, target: to, format: 'text' },
    fetcher,
  )
  const result = data?.data?.translations?.[0]?.translatedText
  if (typeof result !== 'string' || !result.trim()) throw new GoogleFailure('failed')
  return decodeEntities(result)
}
