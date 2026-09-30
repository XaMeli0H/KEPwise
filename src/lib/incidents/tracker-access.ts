// src/lib/incidents/tracker-access.ts — рисовать ли кнопку «Взять место из
// KEPgeo». Чистое решение без сети; факты собирает `tracker-access-server.ts`.
//
// Кнопка обязана отвечать тем же, что ответит действие: отказ на нажатии хуже,
// чем отсутствие кнопки (QA 30.09, F8). Поэтому условия — те же, что у гарда
// `firmContext("view")`, плюс одно своё на карточке ДТП: у машины есть точка.

export interface TrackerAccessFacts {
  /** Право «KEPgeo» (хотя бы просмотр) и не наблюдатель без режима поддержки. */
  allowed: boolean;
  /** KEPgeo включён фирме платформой (`organizations.kepgeo_enabled`). */
  flag: boolean;
  /** Подключение фирмы: провайдер и включено ли (пауза в настройках — `false`). */
  connection: { provider: string | null; enabled: boolean } | null;
  /**
   * У машины ДТП есть точка в `vehicle_positions` активной организации.
   * `undefined` — машина ещё не выбрана (форма «Новое ДТП»), проверку не делаем.
   */
  vehicleHasPosition?: boolean;
}

export function trackerButtonVisible(f: TrackerAccessFacts): boolean {
  if (!f.allowed || !f.flag) return false;
  if (!f.connection || !f.connection.enabled || f.connection.provider !== "kepgeo") return false;
  return f.vehicleHasPosition !== false;
}
