import { describe, expect, it } from 'vitest'
import { inspectionReportEmail, repairReportEmail } from './damage-report'

const inspectionData = {
  vehicleLabel: 'B-01 · B-KEP 1001',
  dateStr: '04.07.2026 14:00',
  inspectorName: 'R. Kuznecov',
  culpritName: null,
  culpritNote: 'найдено на парковке',
  marks: [{ num: 1, typeLabel: 'Царапина', viewLabel: 'Левая сторона', zoneLabel: 'Передняя дверь' }],
  estimate: 350,
  estimateNote: null,
  signatureLines: ['Водитель (И. Петров) ✓', 'Проверяющий (R. Kuznecov) ✓'],
  url: 'https://kepwise.vercel.app/fleet/x/damage',
}

describe('inspectionReportEmail', () => {
  it('builds subject with count and estimate', () => {
    const { subject } = inspectionReportEmail('ru', inspectionData)
    expect(subject).toContain('B-01')
    expect(subject).toContain('1')
    expect(subject).toContain('~350 €')
  })

  it('renders culprit-unknown fallback and escapes html', () => {
    const { html } = inspectionReportEmail('ru', {
      ...inspectionData,
      culpritNote: '<script>x</script>',
    })
    expect(html).toContain('Виновник не установлен')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('Передняя дверь')
  })

  it('localizes to organization locale', () => {
    const { html } = inspectionReportEmail('de', inspectionData)
    expect(html).toContain('Schäden erfasst')
  })
})

describe('repairReportEmail', () => {
  it('builds repair report with resolutions', () => {
    const { subject, html } = repairReportEmail('ru', {
      vehicleLabel: 'B-01',
      dateStr: '04.07.2026',
      performedBy: 'R. K.',
      items: [{ num: 1, typeLabel: 'Вмятина', zoneLabel: 'Задняя панель', resolutionLabel: 'Замена' }],
      note: null,
      url: 'https://example.com',
    })
    expect(subject).toContain('Кузовной ремонт')
    expect(html).toContain('Замена')
    expect(html).toContain('Кузовной ремонт проведён')
  })
})
