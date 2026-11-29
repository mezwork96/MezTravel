// Partage d'un voyage : mise en ligne, personnes invitées, arrêt.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import SyncStatus from '../components/SyncStatus'
import type { Dictionary, Language } from '../i18n'
import { link } from '../route'
import {
  cleanEmail,
  createShared,
  deleteShared,
  getShared,
  isEmail,
  maxInvited,
  saveShared,
  type SharedTrip,
} from '../sync/cloud'
import { failureMessage } from '../sync/messages'
import { toShared } from '../sync/shared'
import { keepBase } from '../sync/sync'
import { useSession, type SyncState } from '../sync/useSync'
import type { Trip } from '../trips'

type Props = {
  t: Dictionary
  language: Language
  trip: Trip
  onChange: (change: (trip: Trip) => Trip) => boolean
  sync: { state: SyncState; run: () => void }
}

export default function ShareView({ t, language, trip, onChange, sync }: Props) {
  const me = useSession()
  const [remote, setRemote] = useState<SharedTrip | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const shareId = trip.share?.id
  const verified = Boolean(me?.verified)

  const load = useCallback(async () => {
    if (!shareId || !verified) return
    try {
      setRemote(await getShared(shareId))
      setError('')
    } catch (failure) {
      setError(failureMessage(t, failure))
    }
  }, [shareId, verified, t])

  useEffect(() => {
    setRemote(null)
    load()
  }, [load])

  async function attempt(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(failureMessage(t, failure))
    }
    setBusy(false)
  }

  function publish() {
    if (!window.confirm(`${t.confirmShare}\n• ${trip.name}`)) return
    attempt(async () => {
      const id = crypto.randomUUID()
      const content = toShared(trip)
      await createShared(id, content)
      if (!onChange((current) => ({ ...current, share: { id } }))) {
        // Sans lien enregistré sur le téléphone, la copie en ligne serait orpheline.
        await deleteShared(id)
        throw new Error('not saved')
      }
      keepBase(id, content)
    })
  }

  // La liste est relue juste avant d'être modifiée.
  const changeInvited = (change: (list: string[]) => string[]) =>
    attempt(async () => {
      const fresh = await getShared(shareId!)
      setRemote(await saveShared(fresh, { invited: change(fresh.invited) }))
    })

  function invite(event: FormEvent) {
    event.preventDefault()
    const address = cleanEmail(email)
    if (!isEmail(address)) return setError(t.cloudBadEmail)
    if (address === me?.email) return setError(t.inviteYourself)
    if (remote && !remote.invited.includes(address) && remote.invited.length >= maxInvited) {
      return setError(t.tooManyInvited)
    }
    changeInvited((list) => (list.includes(address) ? list : [...list, address]))
    setEmail('')
  }

  const forget = () => {
    onChange(({ share: _, ...current }) => current)
    if (shareId) keepBase(shareId, null)
  }

  const owner = remote !== null && remote.owner === me?.uid
  const invitation = `${t.invitationText}\n${window.location.origin}${import.meta.env.BASE_URL}#/account`

  return (
    <>
      <a className="back" href={link(trip.id)}>
        ‹ {trip.name}
      </a>
      <h2 className="page-title">👥 {t.shareTitle}</h2>

      <section className="card">
        <p>
          ✅ <strong>{t.goesOnline}</strong> {t.goesOnlineList}
        </p>
        <p>
          🔒 <strong>{t.staysHere}</strong> {t.staysHereList}
        </p>
        <p className="card warning note">{t.shareWarning}</p>
      </section>

      {!verified && (
        <section className="card">
          <p>{t.needAccount}</p>
          <a className="button wide" href={link('account')}>
            {t.accountTitle} ›
          </a>
        </section>
      )}

      {error && (
        <p className="error card" role="alert">
          {error}
        </p>
      )}

      {verified && !shareId && (
        <button type="button" className="primary wide" disabled={busy} onClick={publish}>
          {t.putOnline}
        </button>
      )}

      {verified && shareId && (
        <>
          <section className="card">
            <SyncStatus t={t} language={language} state={sync.state} onSync={sync.run} />
          </section>

          {owner && (
            <section className="card">
              <h2>{t.invitedTitle}</h2>
              <p className="muted">{t.invitedNote}</p>
              {remote.invited.length === 0 && <p>{t.nobodyInvited}</p>}
              <ul className="plain">
                {remote.invited.map((address) => (
                  <li key={address} className="todo">
                    <div className="item">
                      <span>{address}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`${t.confirmRemoveInvite}\n${address}`)) {
                            changeInvited((list) => list.filter((other) => other !== address))
                          }
                        }}
                      >
                        {t.remove}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <form onSubmit={invite} noValidate>
                <label>
                  {t.friendEmail}
                  <input
                    type="email"
                    autoCapitalize="none"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <button type="submit" className="primary wide" disabled={busy}>
                  {t.inviteButton}
                </button>
              </form>
              <button
                type="button"
                className="wide"
                onClick={() =>
                  navigator.clipboard.writeText(invitation).then(
                    () => setCopied(true),
                    () => setError(t.copyFailed),
                  )
                }
              >
                {copied ? `✓ ${t.copied}` : t.copyInvitation}
              </button>
              <p className="muted">{t.invitationNote}</p>
            </section>
          )}

          {remote && !owner && <p className="card">{t.youAreGuest}</p>}

          {owner && (
            <button
              type="button"
              className="wide"
              disabled={busy}
              onClick={() => {
                if (!window.confirm(t.confirmStopSharing)) return
                attempt(async () => {
                  await deleteShared(shareId)
                  forget()
                })
              }}
            >
              {t.stopSharing}
            </button>
          )}
          {!owner && (
            <button
              type="button"
              className="wide"
              disabled={busy}
              onClick={() => {
                if (window.confirm(t.confirmDisconnect)) forget()
              }}
            >
              {t.disconnect}
            </button>
          )}
        </>
      )}
    </>
  )
}
