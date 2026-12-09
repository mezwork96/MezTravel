// Lecture de texte dans une image, sur le téléphone, avec Tesseract (OCR).
// L'image n'est jamais envoyée : seuls le lecteur et les données de langue sont
// téléchargés (une fois, puis gardés par le navigateur).
import { maxBytes } from './translate.ts'

// Code de langue de l'app → langues de Tesseract (les écritures non latines
// gardent l'anglais pour les chiffres et les marques).
const ocrCodes: Record<string, string> = {
  ja: 'jpn+eng', en: 'eng', it: 'ita', fr: 'fra', de: 'deu', es: 'spa', pt: 'por',
  'zh-CN': 'chi_sim+eng', 'zh-TW': 'chi_tra+eng', ko: 'kor+eng', th: 'tha+eng', vi: 'vie',
  id: 'ind', ms: 'msa', hi: 'hin+eng', ar: 'ara+eng', he: 'heb+eng', tr: 'tur', el: 'ell',
  ru: 'rus', uk: 'ukr', pl: 'pol', cs: 'ces', sk: 'slk', hu: 'hun', ro: 'ron', bg: 'bul',
  hr: 'hrv', sl: 'slv', sr: 'srp', nl: 'nld', da: 'dan', sv: 'swe', no: 'nor', fi: 'fin',
  is: 'isl', et: 'est', lv: 'lav', lt: 'lit', fa: 'fas+eng', sw: 'swa',
}

export const ocrLanguage = (code: string): string => ocrCodes[code] ?? 'eng'

const cjk = '[\\u3040-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef]'
const betweenCjk = new RegExp(`(?<=${cjk}) +(?=${cjk})`, 'g')

// Texte lu → un seul paragraphe, assez court pour le service de traduction.
export function cleanScan(raw: string, limit = maxBytes): { text: string; cut: boolean } {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    // Les lignes sans lettre ni chiffre sont du bruit (traits, ombres).
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
  const joined = lines.join(' ').replace(/\s+/g, ' ').replace(betweenCjk, '').trim()
  const encoder = new TextEncoder()
  let text = ''
  let size = 0
  for (const char of joined) {
    size += encoder.encode(char).length
    if (size > limit) return { text: text.trim(), cut: true }
    text += char
  }
  return { text, cut: false }
}

type Reader = { language: string; worker: { recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> } }
let reader: Promise<Reader> | null = null
let readerLanguage = ''

// Un seul lecteur à la fois : il est refait quand la langue change.
export async function readText(
  image: HTMLCanvasElement,
  language: string,
  stage?: (step: 'load' | 'read') => void,
): Promise<string> {
  const codes = ocrLanguage(language)
  if (!reader || readerLanguage !== codes) {
    stage?.('load')
    const old = reader
    old?.then((r) => r.worker.terminate()).catch(() => {})
    readerLanguage = codes
    // Le script de travail et le moteur viennent de l'app (dossier ocr/) ; seules les
    // données de langue sont téléchargées, une fois, puis gardées par le navigateur.
    const base = `${import.meta.env.BASE_URL}ocr`
    reader = import('tesseract.js').then(async ({ createWorker }) => ({
      language: codes,
      worker: await createWorker(codes.split('+'), 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: base,
        workerBlobURL: false,
      }),
    }))
    // Un échec de téléchargement ne doit pas bloquer les essais suivants.
    reader.catch(() => {
      reader = null
      readerLanguage = ''
    })
  }
  const { worker } = await reader
  stage?.('read')
  const result = await worker.recognize(image)
  return result.data.text
}

export function stopReader(): void {
  const old = reader
  reader = null
  readerLanguage = ''
  old?.then((r) => r.worker.terminate()).catch(() => {})
}
