import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backupState } from '../src/backup.ts'
import { authError, CloudFailure, readDocument, toFields, type SharedTrip } from '../src/sync/cloud.ts'
import { applyShared, merge, parseShared, toShared, type SharedContent } from '../src/sync/shared.ts'
import { syncOnce } from '../src/sync/sync.ts'
import { parseData, type Activity, type Trip } from '../src/trips.ts'

const activity = (id: string, title = id): Activity => ({
  id, date: '2027-04-01', time: '', title, place: '', notes: '',
})

const trip = (changes: Partial<Trip> = {}): Trip => ({
  id: 't', name: 'Japon', destination: 'Tokyo', startDate: '2027-04-01', endDate: '2027-04-05',
  activities: [activity('a'), activity('b')], items: [], updatedAt: 'x', ...changes,
})

const titles = (c: SharedContent) => c.activities.map((a) => a.title)

test('le rappel de copie de sécurité', () => {
  assert.equal(backupState(null, '2027-04-20'), 'never')
  assert.equal(backupState('n’importe quoi', '2027-04-20'), 'never')
  assert.equal(backupState('2027-04-06', '2027-04-20'), 'ok')
  assert.equal(backupState('2027-04-05', '2027-04-20'), 'old')
})

test('le journal, les photos et les PDF ne partent jamais en ligne', () => {
  const shared = toShared(trip({
    diary: [{ date: '2027-04-01', text: 'SECRET-JOURNAL' }],
    photos: [{ id: 'p', date: '2027-04-01', caption: 'SECRET-PHOTO' }],
    bookings: [{ id: 'h', type: 'stay', title: 'Hôtel', date: '2027-04-01', time: '', endDate: '2027-04-02', endTime: '', notes: '', file: { id: 'f', name: 'SECRET.pdf' } }],
    share: { id: 'x' },
  }))
  assert.doesNotMatch(JSON.stringify(shared), /SECRET|"share"|"file"/)
})

test('ce qui est privé reste sur le téléphone quand on reçoit des changements', () => {
  const mine = trip({
    diary: [{ date: '2027-04-01', text: 'privé' }],
    bookings: [{ id: 'h', type: 'stay', title: 'Hôtel', date: '2027-04-01', time: '', endDate: '2027-04-02', endTime: '', notes: '', file: { id: 'f', name: 'a.pdf' } }],
  })
  const online = toShared(mine)
  const next = applyShared(mine, { ...online, bookings: [{ ...online.bookings![0], title: 'Autre nom' }] })
  assert.equal(next.diary![0].text, 'privé')
  assert.equal(next.bookings![0].file!.name, 'a.pdf')
  assert.equal(next.bookings![0].title, 'Autre nom')
  assert.ok(parseData(JSON.stringify({ version: 1, trips: [next] })))
})

test('les changements de deux personnes sont réunis', () => {
  const base = toShared(trip())
  const mine = toShared(trip({ activities: [activity('a', 'A modifiée'), activity('b'), activity('c')] }))
  const theirs = toShared(trip({ name: 'Japon 2027', activities: [activity('a'), activity('b'), activity('d')] }))
  const result = merge(base, mine, theirs)
  assert.deepEqual(titles(result).sort(), ['A modifiée', 'b', 'c', 'd'])
  assert.equal(result.name, 'Japon 2027')
})

test('une suppression est suivie, mais une modification l’emporte sur elle', () => {
  const base = toShared(trip())
  const without = toShared(trip({ activities: [activity('b')] }))
  assert.deepEqual(titles(merge(base, without, base)), ['b'])
  assert.deepEqual(titles(merge(base, base, without)), ['b'])
  const edited = toShared(trip({ activities: [activity('a', 'gardée'), activity('b')] }))
  assert.ok(titles(merge(base, without, edited)).includes('gardée'))
  assert.ok(titles(merge(base, edited, without)).includes('gardée'))
})

test('sans état commun, rien n’est supprimé', () => {
  const result = merge(null, toShared(trip({ activities: [activity('a')] })), toShared(trip({ activities: [activity('b')] })))
  assert.deepEqual(titles(result).sort(), ['a', 'b'])
})

test('une dépense garde ses personnes même si l’une a été retirée ailleurs', () => {
  const members = [{ id: 'm1', name: 'M' }, { id: 'm2', name: 'F' }]
  const base = toShared(trip({ currency: 'EUR', members, expenses: [] }))
  const expense = { id: 'e', date: '2027-04-01', title: 'Repas', amount: 1000, currency: 'EUR', rate: 1, payerId: 'm2', shares: [{ memberId: 'm2', amount: 1000 }] }
  const mine = toShared(trip({ currency: 'EUR', members, expenses: [expense] }))
  const theirs = toShared(trip({ currency: 'EUR', members: [members[0]], expenses: [] }))
  const result = merge(base, mine, theirs)
  assert.ok(result.members!.some((m) => m.id === 'm2'))
  assert.ok(parseShared(JSON.stringify(result)))
})

test('un contenu reçu abîmé ou inattendu est refusé ou nettoyé', () => {
  assert.equal(parseShared('pas du json'), null)
  assert.equal(parseShared(JSON.stringify({ ...toShared(trip()), startDate: '20277-01-01' })), null)
  assert.equal(parseShared(JSON.stringify({ ...toShared(trip()), activities: [{ ...activity('a'), source: 'javascript:alert(1)' }] })), null)
  const cleaned = parseShared(JSON.stringify({ ...toShared(trip()), id: 'autre', share: { id: 'autre' }, diary: [{ date: '2027-04-01', text: 'injecté' }] }))!
  assert.doesNotMatch(JSON.stringify(cleaned), /autre|injecté/)
})

const document = (version: number, content: SharedContent) => ({
  name: 'projects/p/databases/(default)/documents/trips/s1',
  updateTime: `t${version}`,
  fields: toFields('u1', ['ami@example.com'], version, content, 'u1'),
})

test('lit et écrit la forme des documents de la base', () => {
  const read = readDocument(document(3, toShared(trip())))
  assert.deepEqual([read.id, read.owner, read.version, read.invited], ['s1', 'u1', 3, ['ami@example.com']])
  assert.throws(() => toFields('u', [], 1, toShared(trip({ destination: 'x'.repeat(1_000_000) })), 'u'), CloudFailure)
})

test('traduit les erreurs de connexion', () => {
  assert.equal(authError('INVALID_LOGIN_CREDENTIALS'), 'wrongLogin')
  assert.equal(authError('WEAK_PASSWORD : Password should be at least 6 characters'), 'weakPassword')
  assert.equal(authError('TOKEN_EXPIRED'), 'signedOut')
  assert.equal(authError('AUTRE'), 'failed')
})

test('après un conflit, la synchronisation relit et ne perd rien', async () => {
  let online: SharedTrip = readDocument(document(1, toShared(trip())))
  let writes = 0
  const result = await syncOnce('s1', trip({ activities: [activity('a'), activity('b'), activity('mine')] }), toShared(trip()), {
    get: async () => online,
    save: async (known, changes) => {
      if (writes++ === 0) {
        online = readDocument(document(2, toShared(trip({ activities: [activity('a'), activity('b'), activity('theirs')] }))))
        throw new CloudFailure('conflict')
      }
      online = readDocument(document(known.version + 1, changes.content!))
      return online
    },
  })
  assert.deepEqual(titles(result.content).sort(), ['a', 'b', 'mine', 'theirs'])
  assert.equal(online.version, 3)
})

test('rien n’est écrit quand il n’y a rien de nouveau', async () => {
  const online = readDocument(document(1, toShared(trip())))
  await syncOnce('s1', trip(), toShared(trip()), { get: async () => online, save: async () => assert.fail('écriture inutile') })
})
