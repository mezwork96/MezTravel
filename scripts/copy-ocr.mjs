// Copie le lecteur de texte (Tesseract : script de travail et moteur WebAssembly) pour
// qu'il soit servi par l'app elle-même, sans dépendre d'un autre site au démarrage.
// Seules les variantes « lstm » servent ; le navigateur choisit la plus rapide qu'il gère.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'

rmSync('public/ocr', { recursive: true, force: true })
mkdirSync('public/ocr', { recursive: true })
copyFileSync('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js')
for (const name of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  copyFileSync(`node_modules/tesseract.js-core/${name}.wasm.js`, `public/ocr/${name}.wasm.js`)
}
