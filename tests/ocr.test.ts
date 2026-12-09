import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanScan, ocrLanguage } from '../src/ocr.ts'
import { translationLanguages } from '../src/translate.ts'

test('chaque langue de traduction a une langue de lecture', () => {
  for (const code of translationLanguages) {
    assert.match(ocrLanguage(code), /^[a-z_]+(\+[a-z_]+)?$/, code)
  }
  assert.equal(ocrLanguage('ja'), 'jpn+eng')
})

test('le texte lu devient un seul paragraphe propre', () => {
  const { text, cut } = cleanScan('  Ramen   Shop \n\n ---- \n  Open  ')
  assert.equal(text, 'Ramen Shop Open')
  assert.equal(cut, false)
})

test('les espaces ajoutés entre caractères japonais sont retirés', () => {
  assert.equal(cleanScan('お 会 計\nラーメン 屋').text, 'お会計ラーメン屋')
  assert.equal(cleanScan('Menu お 品 書 き').text, 'Menu お品書き')
})

test('un texte trop long est coupé sans casser un caractère', () => {
  const { text, cut } = cleanScan('日本語'.repeat(100), 100)
  assert.equal(cut, true)
  assert.equal(new TextEncoder().encode(text).length <= 100, true)
  assert.doesNotMatch(text, /�/)
  assert.equal(cleanScan('', 100).text, '')
})
