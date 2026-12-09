import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failureKind, GoogleFailure, googleRead, googleTranslate, looksLikeKey } from '../src/google.ts'

const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status })

test('la clé est envoyée dans un en-tête, jamais dans l’adresse', async () => {
  let seen: { url: string; headers: Record<string, string> } | null = null
  await googleRead('abc', 'CLE-DE-TEST-1234567890', async (url, init) => {
    seen = { url: String(url), headers: init!.headers as Record<string, string> }
    return new Response(JSON.stringify({ responses: [{ fullTextAnnotation: { text: '出口' } }] }))
  })
  assert.doesNotMatch(seen!.url, /CLE-DE-TEST|key=/)
  assert.equal(seen!.headers['X-Goog-Api-Key'], 'CLE-DE-TEST-1234567890')
})

test('lit le texte reconnu, ou rien', async () => {
  assert.equal(await googleRead('a', 'k', answer({ responses: [{ fullTextAnnotation: { text: 'Exit\n出口' } }] })), 'Exit\n出口')
  assert.equal(await googleRead('a', 'k', answer({ responses: [{}] })), '')
})

test('les erreurs de Google sont classées', async () => {
  assert.equal(failureKind(403), 'key')
  assert.equal(failureKind(429), 'quota')
  assert.equal(failureKind(500), 'failed')
  await assert.rejects(googleRead('a', 'k', answer({}, 403)), (e: GoogleFailure) => e.kind === 'key')
  await assert.rejects(googleRead('a', 'k', answer({ responses: [{ error: { code: 429 } }] })), (e: GoogleFailure) => e.kind === 'quota')
  await assert.rejects(googleTranslate('a', 'ja', 'it', 'k', async () => { throw new Error('réseau') }), (e: GoogleFailure) => e.kind === 'failed')
})

test('la traduction décode les codes HTML et refuse une réponse vide', async () => {
  const ok = answer({ data: { translations: [{ translatedText: 'L&#39;uscita' }] } })
  assert.equal(await googleTranslate('出口', 'ja', 'it', 'k', ok), 'L\'uscita')
  await assert.rejects(googleTranslate('a', 'ja', 'it', 'k', answer({ data: { translations: [] } })), GoogleFailure)
})

test('reconnaît la forme d’une clé', () => {
  assert.equal(looksLikeKey('AIzaSyA-0123456789abcdefghijklmnopqrstu'), true)
  assert.equal(looksLikeKey('pas une clé'), false)
  assert.equal(looksLikeKey(''), false)
})
