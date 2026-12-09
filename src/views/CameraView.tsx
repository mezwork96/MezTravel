// Traduction d'un texte lu par l'appareil photo (ou dans une photo choisie).
// La lecture (OCR) se fait sur le téléphone ; seul le texte lu part à MyMemory.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { readCache, writeCache } from '../cache'
import type { Dictionary, Language } from '../i18n'
import { getKey, GoogleFailure, googleRead, googleTranslate, looksLikeKey, setKey } from '../google'
import { cleanScan, readText, stopReader, type Layout } from '../ocr'
import { link } from '../route'
import { speak, stopSpeaking } from '../speech'
import { QuotaError, translate, translationLanguages } from '../translate'

type Props = { t: Dictionary; language: Language }

type Failure =
  | 'cameraDenied' | 'cameraUnavailable' | 'cameraNoText' | 'cameraOcrFailed' | 'translateQuota' | 'translateError'
  | 'googleKeyMissing' | 'googleKeyInvalid' | 'googleQuota' | 'googleFailed' | 'cameraNotReady'
type Result = { text: string; result: string; cut: boolean; from: string; to: string }
type Engine = 'free' | 'google'

const maxLive = 10
const liveEvery = 4000
const maxSide = 1800
// Google n'a pas la limite de 500 octets de MyMemory.
const googleBytes = 3000

// Une lecture qui ne répond pas ne doit pas bloquer l'écran pour toujours.
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        window.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

const detailOf = (error: unknown) => String(error instanceof Error ? error.message : error).slice(0, 160)

const googleFailure =(error: GoogleFailure): Failure =>
  ({ key: 'googleKeyInvalid', quota: 'googleQuota', failed: 'googleFailed' } as const)[error.kind]

export default function CameraView({ t, language }: Props) {
  const saved = readCache<{ from: string; to: string; engine?: Engine; layout?: Layout }>('meztravel.camera')
  const [layout, setLayout] = useState<Layout>(
    saved?.layout === 'sign' || saved?.layout === 'vertical' ? saved.layout : 'block',
  )
  const [from, setFrom] = useState(saved?.from ?? 'ja')
  const [to, setTo] = useState(saved?.to ?? language)
  const [engine, setEngine] = useState<Engine>(saved?.engine === 'google' ? 'google' : 'free')
  const [key, setKeyState] = useState(getKey)
  const [draft, setDraft] = useState('')
  const [keyMessage, setKeyMessage] = useState<'googleKeySaved' | 'googleKeyBad' | 'saveFailed' | null>(null)
  const google = engine === 'google'
  const [cameraOn, setCameraOn] = useState(false)
  const [live, setLive] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [stopped, setStopped] = useState(false)
  const [done, setDone] = useState<Result | null>(null)
  const [speakFailed, setSpeakFailed] = useState(false)
  // Étape en cours et détail technique de l'erreur, pour comprendre un blocage.
  const [step, setStep] = useState<'load' | 'read' | 'translate' | null>(null)
  const [detail, setDetail] = useState('')

  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const busy = useRef(false)
  const lastText = useRef('')
  const liveCount = useRef(0)
  const request = useRef(0)

  useEffect(() => writeCache('meztravel.camera', { from, to, engine, layout }), [from, to, engine, layout])

  // Le texte vertical n'existe que pour le japonais.
  const layoutNow: Layout = layout === 'vertical' && from !== 'ja' ? 'block' : layout

  // Avec Google, pas de mode direct : chaque lecture consomme du quota.
  useEffect(() => {
    if (google) setLive(false)
  }, [google])

  function shutCamera() {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
  }

  useEffect(
    () => () => {
      request.current++
      shutCamera()
      stopReader()
      stopSpeaking()
    },
    [],
  )

  useEffect(() => {
    const element = video.current
    if (cameraOn && element && stream.current) {
      element.srcObject = stream.current
      element.play().catch(() => {})
    }
  }, [cameraOn])

  async function start() {
    setFailure(null)
    setStopped(false)
    if (!navigator.mediaDevices?.getUserMedia) return setFailure('cameraUnavailable')
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      setCameraOn(true)
    } catch (error) {
      const blocked = error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name)
      setFailure(blocked ? 'cameraDenied' : 'cameraUnavailable')
    }
  }

  function stop() {
    shutCamera()
    setCameraOn(false)
    setLive(false)
  }

  // Une seule lecture à la fois ; en mode direct, un texte déjà traduit est ignoré.
  async function scan(source: CanvasImageSource, width: number, height: number, auto: boolean) {
    if (busy.current) return
    if (!width || !height) {
      // L'image de la caméra n'est pas encore arrivée : on le dit au lieu de ne rien faire.
      if (!auto) setFailure('cameraNotReady')
      return
    }
    busy.current = true
    const id = ++request.current
    if (!auto) {
      setScanning(true)
      setFailure(null)
      setDetail('')
    }
    setStep(google ? 'read' : null)
    try {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, maxSide / Math.max(width, height))
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height)
      const apiKey = key.trim()
      if (google && !apiKey) {
        setFailure('googleKeyMissing')
        return
      }
      let raw: string
      try {
        raw = google
          ? await googleRead(canvas.toDataURL('image/jpeg', 0.85).split(',')[1], apiKey)
          : await withTimeout(readText(canvas, from, setStep, layoutNow), 90_000)
      } catch (error) {
        // Un lecteur resté bloqué est jeté : l'essai suivant en prépare un neuf.
        if (!google) stopReader()
        if (id === request.current) {
          setFailure(error instanceof GoogleFailure ? googleFailure(error) : 'cameraOcrFailed')
          if (!(error instanceof GoogleFailure)) setDetail(detailOf(error))
        }
        return
      }
      const { text, cut } = cleanScan(raw, google ? googleBytes : undefined)
      if (id !== request.current) return
      if (!text) {
        if (!auto) setFailure('cameraNoText')
        return
      }
      if (auto && text === lastText.current) return
      lastText.current = text
      setSpeakFailed(false)
      setStep('translate')
      const result = google ? await googleTranslate(text, from, to, apiKey) : await translate(text, from, to)
      if (id !== request.current) return
      setDone({ text, result, cut, from, to })
      setFailure(null)
      if (auto && ++liveCount.current >= maxLive) {
        setLive(false)
        setStopped(true)
      }
    } catch (error) {
      if (id !== request.current) return
      if (error instanceof GoogleFailure) setFailure(googleFailure(error))
      else {
        setFailure(error instanceof QuotaError ? 'translateQuota' : 'translateError')
        setDetail(detailOf(error))
      }
    } finally {
      busy.current = false
      setStep(null)
      if (!auto) setScanning(false)
    }
  }

  // Le minuteur appelle toujours la version la plus récente (langues à jour).
  const latest = useRef(scan)
  latest.current = scan

  useEffect(() => {
    if (!live || !cameraOn) return
    liveCount.current = 0
    setStopped(false)
    const timer = window.setInterval(() => {
      const element = video.current
      if (element?.videoWidth) latest.current(element, element.videoWidth, element.videoHeight, true)
    }, liveEvery)
    return () => window.clearInterval(timer)
  }, [live, cameraOn, from, to])

  async function fromPhoto(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file)
      await scan(bitmap, bitmap.width, bitmap.height, false)
      bitmap.close()
    } catch {
      setFailure('cameraUnavailable')
    }
  }

  const names = new Intl.DisplayNames([language], { type: 'language' })
  const options = translationLanguages
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, language))

  const select = (label: string, value: string, change: (code: string) => void) => (
    <label>
      {label}
      <select
        value={value}
        onChange={(e) => {
          change(e.target.value)
          lastText.current = ''
          setDone(null)
          setFailure(null)
        }}
      >
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <>
      <a className="back" href={link()}>
        ‹ {t.myTrips}
      </a>
      <h2 className="page-title">📷 {t.cameraTitle}</h2>

      <section className="card">
        <p>{t.cameraIntro}</p>
        <div className="chips" role="group" aria-label={t.cameraEngine}>
          {(['free', 'google'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="chip"
              aria-pressed={engine === option}
              onClick={() => {
                setEngine(option)
                lastText.current = ''
                setDone(null)
                setFailure(null)
              }}
            >
              {option === 'free' ? t.engineFree : t.engineGoogle}
            </button>
          ))}
        </div>
        {google ? (
          <div>
            <label>
              {t.googleKeyLabel}
              <input
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={draft}
                placeholder={key ? '••••••••••••' : ''}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setKeyMessage(null)
                }}
              />
            </label>
            <p className="muted">{t.googleKeyHelp}</p>
            <div className="actions">
              <button
                type="button"
                disabled={!draft}
                onClick={() => {
                  const value = draft.trim()
                  if (!looksLikeKey(value)) return setKeyMessage('googleKeyBad')
                  if (!setKey(value)) return setKeyMessage('saveFailed')
                  setKeyState(value)
                  setDraft('')
                  setKeyMessage('googleKeySaved')
                }}
              >
                {t.googleKeySave}
              </button>
              {key && (
                <button
                  type="button"
                  onClick={() => {
                    setKey('')
                    setKeyState('')
                    setKeyMessage(null)
                  }}
                >
                  {t.googleKeyRemove}
                </button>
              )}
            </div>
            {keyMessage && (
              <p role="status" className={keyMessage === 'googleKeySaved' ? 'success' : 'error'}>
                {t[keyMessage]}
              </p>
            )}
            <p className="muted">{t.googleNoLive}</p>
          </div>
        ) : (
          <p className="muted">{t.cameraFirstTime}</p>
        )}
        {select(t.fromCurrency, from, setFrom)}
        {!google && (
          <div>
            <p className="muted">{t.layoutTitle}</p>
            <div className="chips" role="group" aria-label={t.layoutTitle}>
              {(from === 'ja' ? (['sign', 'block', 'vertical'] as const) : (['sign', 'block'] as const)).map(
                (option) => (
                  <button
                    key={option}
                    type="button"
                    className="chip"
                    aria-pressed={layoutNow === option}
                    onClick={() => {
                      setLayout(option)
                      lastText.current = ''
                    }}
                  >
                    {option === 'sign' ? t.layoutSign : option === 'block' ? t.layoutBlock : t.layoutVertical}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        <button
          type="button"
          className="wide"
          onClick={() => {
            setFrom(to)
            setTo(from)
            lastText.current = ''
            setDone(null)
          }}
        >
          ⇅ {t.swap}
        </button>
        {select(t.toCurrency, to, setTo)}
        {from === to && <p className="error">{t.sameLanguage}</p>}

        {cameraOn ? (
          <>
            <video ref={video} className="camera-video" playsInline muted autoPlay />
            <button
              type="button"
              className="primary wide"
              disabled={scanning || from === to}
              onClick={() => {
                const element = video.current
                if (element) scan(element, element.videoWidth, element.videoHeight, false)
              }}
            >
              {scanning ? t.cameraReading : t.cameraScan}
            </button>
            <label className="check">
              <input
                type="checkbox"
                checked={live}
                disabled={from === to || google}
                onChange={(e) => setLive(e.target.checked)}
              />{' '}
              {t.cameraLive}
            </label>
            <button type="button" className="wide" onClick={stop}>
              {t.cameraStop}
            </button>
          </>
        ) : (
          <button type="button" className="primary wide" onClick={start}>
            {t.cameraStart}
          </button>
        )}

        <label className="button wide">
          {t.cameraPhoto}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={fromPhoto}
            disabled={scanning || from === to}
            className="hidden-input"
          />
        </label>

        {scanning && (
          <p role="status">
            {step === 'load' ? t.cameraStepLoad : step === 'translate' ? t.cameraStepTranslate : t.cameraStepRead}
          </p>
        )}
        {stopped && <p role="status" className="muted">{t.cameraLiveStopped}</p>}
        {failure && (
          <p role="alert" className="error">
            {t[failure]}
          </p>
        )}
        {failure && detail && (
          <p className="muted">
            {t.cameraDetail}: {detail}
          </p>
        )}

        {done && (
          <>
            <p className="muted">{t.cameraRead}:</p>
            <p lang={done.from} dir="auto">
              {done.text}
            </p>
            <p className="translation" lang={done.to} dir="auto" role="status">
              {done.result}
            </p>
            {done.cut && <p className="muted">{t.cameraCut}</p>}
            <button
              type="button"
              onClick={() => {
                setSpeakFailed(false)
                speak(done.result, done.to, () => setSpeakFailed(true))
              }}
            >
              🔊 {t.listenAloud}
            </button>
            {speakFailed && (
              <p role="alert" className="error">
                {t.speakFailed}
              </p>
            )}
          </>
        )}
        <p className="card warning note">{google ? t.googlePrivacy : t.translatePrivacy}</p>
        <p className="muted">{t.cameraTips}</p>
        <p className="muted">
          <a href="https://github.com/naptha/tesseract.js" target="_blank" rel="noreferrer">
            Tesseract
          </a>{' '}
          ·{' '}
          <a href="https://mymemory.translated.net/" target="_blank" rel="noreferrer">
            MyMemory
          </a>
        </p>
      </section>
    </>
  )
}
