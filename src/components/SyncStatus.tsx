// État de la synchronisation d'un voyage partagé.
import type { Dictionary, Language } from '../i18n'
import type { SyncState } from '../sync/useSync'
import { cloudMessage } from '../sync/messages'

type Props = { t: Dictionary; language: Language; state: SyncState; onSync: () => void }

export default function SyncStatus({ t, language, state, onSync }: Props) {
  return (
    <div className="sync">
      <p role="status" className={state.kind === 'error' ? 'error' : 'muted'}>
        👥{' '}
        {state.kind === 'syncing' && t.syncing}
        {state.kind === 'done' &&
          `${t.synced} ${new Date(state.at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}`}
        {state.kind === 'error' && cloudMessage(t, state.code)}
        {state.kind === 'off' && t.syncOff}
      </p>
      {state.kind !== 'off' && (
        <button type="button" disabled={state.kind === 'syncing'} onClick={onSync}>
          {t.syncNow}
        </button>
      )}
    </div>
  )
}
