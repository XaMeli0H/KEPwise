import { describe, expect, it } from 'vitest'
import {
  hasRequiredSignatures,
  openMarkIds,
  parseSignatureDataUrl,
  MAX_SIGNATURE_BYTES,
} from './damage-sessions'

describe('hasRequiredSignatures', () => {
  it('requires driver and inspector', () => {
    expect(hasRequiredSignatures([{ role: 'driver' }, { role: 'inspector' }])).toBe(true)
    expect(hasRequiredSignatures([{ role: 'driver' }])).toBe(false)
    expect(hasRequiredSignatures([{ role: 'inspector' }])).toBe(false)
    expect(hasRequiredSignatures([])).toBe(false)
  })

  it('witness is optional', () => {
    expect(
      hasRequiredSignatures([{ role: 'driver' }, { role: 'inspector' }, { role: 'witness' }]),
    ).toBe(true)
    expect(hasRequiredSignatures([{ role: 'witness' }])).toBe(false)
  })

  it('rejects duplicate roles', () => {
    expect(
      hasRequiredSignatures([{ role: 'driver' }, { role: 'driver' }, { role: 'inspector' }]),
    ).toBe(false)
  })
})

describe('openMarkIds', () => {
  it('filters out closed marks', () => {
    expect(openMarkIds(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c'])
    expect(openMarkIds(['a'], [])).toEqual(['a'])
    expect(openMarkIds([], ['x'])).toEqual([])
  })
})

describe('parseSignatureDataUrl', () => {
  const png = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64')

  it('decodes a png data url', () => {
    const buf = parseSignatureDataUrl(png)
    expect(buf).not.toBeNull()
    expect(buf!.toString()).toBe('fake-png-bytes')
  })

  it('rejects non-png and malformed input', () => {
    expect(parseSignatureDataUrl('data:image/jpeg;base64,abc')).toBeNull()
    expect(parseSignatureDataUrl('hello')).toBeNull()
    expect(parseSignatureDataUrl('data:image/png;base64,')).toBeNull()
  })

  it('rejects oversized signatures', () => {
    const big = 'data:image/png;base64,' + Buffer.alloc(MAX_SIGNATURE_BYTES + 1).toString('base64')
    expect(parseSignatureDataUrl(big)).toBeNull()
  })
})

describe('parseSignatureDataUrl: посторонние символы', () => {
  it('отвергает подпись с кавычкой и атрибутом — иначе она вырвется из тега img', () => {
    // Buffer.from(..., 'base64') молча выбрасывает мусор, поэтому проверка
    // «раскодировалось — значит валидно» пропускала строку, которая в отчёте
    // становилась вторым атрибутом тега и выполняла свой код.
    const attack = 'data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)'
    expect(parseSignatureDataUrl(attack)).toBeNull()
  })

  it('отвергает пробелы и переводы строк внутри base64', () => {
    expect(parseSignatureDataUrl('data:image/png;base64,iVBO Rw0KGgo=')).toBeNull()
    expect(parseSignatureDataUrl('data:image/png;base64,iVBO\nRw0KGgo=')).toBeNull()
  })

  it('нормальную подпись по-прежнему принимает', () => {
    expect(parseSignatureDataUrl('data:image/png;base64,iVBORw0KGgo=')).not.toBeNull()
  })
})
