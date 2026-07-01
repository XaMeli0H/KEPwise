// Типы для схемы осмотра фургона (5 сторон: перед, зад, левая, правая, крыша).
//
// При интеграции сверьте с вашим src/types/database.ts — после того как
// накатите supabase/migrations/vehicle_inspections.sql и перегенерируете
// типы (`supabase gen types typescript`), таблицы vehicle_inspections /
// vehicle_inspection_damages там появятся автоматически. Эти интерфейсы —
// ручной вариант на случай, если генерация ещё не подключена.

export type VehicleView = 'front' | 'rear' | 'left' | 'right' | 'top'

export type DamageSeverity = 'light' | 'medium' | 'severe'

export interface DamageMark {
  view: VehicleView
  zoneId: string
  label: string
  severity?: DamageSeverity | null
  comment?: string | null
  photoUrl?: string | null
}

export interface VehicleInspectionRow {
  id: string
  vehicle_id: string
  created_by: string | null
  status: 'draft' | 'submitted'
  created_at: string
  submitted_at: string | null
}

export interface VehicleInspectionDamageRow {
  id: string
  inspection_id: string
  view: VehicleView
  zone_id: string
  label: string
  severity: DamageSeverity | null
  comment: string | null
  photo_url: string | null
  created_at: string
}

export interface SaveInspectionResult {
  success: boolean
  inspectionId?: string
  error?: string
}
