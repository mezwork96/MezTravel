// Mon accès pour le partage, et les voyages partagés avec moi.
// Le mot de passe est envoyé à Firebase et n'est jamais enregistré par l'app.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { Dictionary, Language } from '../i18n'
import { link } from '../route'
import {
  checkVerified,
  cleanEmail,
  isEmail,
  myShared,
  sendPasswordReset,
  sendVerification,
  signIn,
  signOut,
  signUp,
  type SharedTrip,
} from '../sync/cloud'
import { failureMessage } from '../sync/messages'
import { applyShared } from '../sync/shared'
import { keepBase } from '../sync/sync'
import { useSession } from '../sync/useSync'
import type { Update } from '../store'
import { upsert, type Trip } from '../trips'

type Props = { t: Dictionary; language: Language; trips: Trip[]; update: Update }

const minPassword = 8

export default function AccountView({ t, language, trips, update }: Props) {
  const me = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [shared, setShared] = useState<SharedTrip[] | null>(null)

  // Une seule action à la fois, avec un message clair en cas d'échec.
  async function attempt(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (failure) {
      setError(failureMessage(t, failure))
    }
    setBusy(false)
  }

  const load = useCallback(async () => {
    try {
      setShared(await myShared())
      setError('')
    } catch (failure) {
      setError(failureMessage(t, failure))
    }
  }, [t])

  const verified = Boolean(me?.verified)
  useEffect(() => {
    setShared(null)
    if (verified) load()
  }, [verified, load])

  function submit(event: FormEvent) {
    event.preventDefault()
    const address = cleanEmail(email)
    if (!isEmail(address)) return setError(t.cloudBadEmail)
    if (creating && password.length < minPassword) return setError(t.passwordTooShort)
    if (!password) return setError(t.passwordRequired)
    attempt(async () => {
      if (creating) await signUp(address, password, language)
      else await signIn(address, password)
      setPassword('')
    })
  }

  function add(item: SharedTrip) {
    const trip = applyShared(
      {
        id: item.id,
        name: '',
        destination: '',
        startDate: item.content.startDate,
        endDate: item.content.endDate,
        activities: [],
        items: [],
        share: { id: item.id },
        updatedAt: new Date().toISOString(),
      },
      item.content,
    )
    if (update((data) => ({ ...data, trips: upsert(data.trips, trip) }))) {
      keepBase(item.id, item.content)
      window.location.hash = link(trip.id)
    } else setError(t.saveFailed)
  }

  const message = (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
    </>
  )

  return (
    <>
      <a className="back" href={link()}>
        ‹ {t.myTrips}
      </a>
      <h2 className="page-title">👥 {t.accountTitle}</h2>

      {!me && (
        <form className="card" onSubmit={submit} noValidate>
          <p>{t.accountIntro}</p>
          <div className="chips" role="group" aria-label={t.accountTitle}>
            {([false, true] as const).map((option) => (
              <button
                key={String(option)}
                type="button"
                className="chip"
                aria-pressed={creating === option}
                onClick={() => {
                  setCreating(option)
                  setError('')
                  setNotice('')
                }}
              >
                {option ? t.createAccount : t.haveAccount}
              </button>
            ))}
          </div>
          <label>
            {t.email}
            <input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            {t.password}
            <input
              type="password"
              autoComplete={creating ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {creating && <p className="muted">{t.newPasswordNote}</p>}
          <p className="muted">{t.accountPrivacy}</p>
          {message}
          <button type="submit" className="primary wide" disabled={busy}>
            {creating ? t.createAccount : t.signIn}
          </button>
          {!creating && (
            <button
              type="button"
              className="wide"
              disabled={busy}
              onClick={() => {
                const address = cleanEmail(email)
                if (!isEmail(address)) return setError(t.cloudBadEmail)
                attempt(async () => {
                  await sendPasswordReset(address, language)
                  setNotice(t.resetSent)
                })
              }}
            >
              {t.forgotPassword}
            </button>
          )}
        </form>
      )}

      {me && !me.verified && (
        <section className="card">
          <p>
            <strong>{me.email}</strong>
          </p>
          <p>{t.verifyNote}</p>
          {message}
          <button
            type="button"
            className="primary wide"
            disabled={busy}
            onClick={() =>
              attempt(async () => {
                if (!(await checkVerified())) setError(t.notVerifiedYet)
              })
            }
          >
            {t.checkVerification}
          </button>
          <button
            type="button"
            className="wide"
            disabled={busy}
            onClick={() =>
              attempt(async () => {
                await sendVerification(language)
                setNotice(t.verificationSent)
              })
            }
          >
            {t.resendVerification}
          </button>
          <button type="button" className="wide" onClick={signOut}>
            {t.signOut}
          </button>
        </section>
      )}

      {me?.verified && (
        <>
          <section className="card">
            <p>
              {t.signedInAs} <strong>{me.email}</strong>
            </p>
            <button type="button" className="wide" onClick={signOut}>
              {t.signOut}
            </button>
          </section>
          <section className="card">
            <h2>{t.sharedTrips}</h2>
            {message}
            {shared === null && !error && <p role="status">{t.syncing}</p>}
            {shared?.length === 0 && <p>{t.noSharedTrips}</p>}
            <ul className="plain">
              {shared?.map((item) => {
                const local = trips.find((trip) => trip.share?.id === item.id)
                return (
                  <li key={item.id}>
                    <p>
                      <strong>{item.content.name}</strong>
                      <br />
                      <span className="muted">{item.content.destination}</span>
                    </p>
                    {local ? (
                      <a className="button wide" href={link(local.id)}>
                        {t.openTrip}
                      </a>
                    ) : trips.some((trip) => trip.id === item.id) ? (
                      <p className="muted">{t.alreadyHere}</p>
                    ) : (
                      <button type="button" className="primary wide" onClick={() => add(item)}>
                        {t.addToPhone}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
            <button type="button" className="wide" disabled={busy} onClick={() => attempt(load)}>
              {t.refreshList}
            </button>
          </section>
        </>
      )}
    </>
  )
}
