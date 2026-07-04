# Damage Sessions (Ф2+Ф3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Прототип-эталон UX — scratchpad/final.html (утверждён пользователем); UI портируется с него 1:1 на React.

**Goal:** Сессии осмотра (виновник → подписи → оценка → письмо в бюро) и кузовной ремонт (закрытие меток без удаления) поверх меток v2 (Ф1, выполнена).

**Architecture:** Черновик сессии живёт на клиенте (как в прототипе); один server action `submitVehicleInspection` атомарно пишет осмотр+метки+подписи(Storage)+оценку и шлёт письмо. Ремонт — `createBodyRepair` с `repair_items` (append-only, метки не мутируются). Открытая метка = метка submitted-осмотра без repair_item. Хаб `/fleet/[id]/damage` — server component, весь интерактив в клиентских компонентах.

**Spec:** `docs/superpowers/specs/2026-07-04-damage-sessions-repair-design.md`.

### Task 1: Миграция 044 + db:reset
`supabase/migrations/20260704130000_044_damage_sessions.sql` — по спеке: колонки инспекций (culprit_employee_id, culprit_note, repair_cost_estimate, estimate_note), `vehicle_damage_signatures` (unique (inspection_id, role)), `vehicle_damage_repairs` + `vehicle_damage_repair_items` (unique mark_id), `organizations.damage_report_email`, бакет `signatures` (select+insert, без delete), ужесточение RLS: у инспекций update/delete только в `draft`; у marks/signatures/repairs/items — только insert+select.

- [x] Написать миграцию → `npm run db:reset` → commit.

### Task 2: Типы + чистая логика + email-билдер (TDD)
- [x] `vehicle-inspection.ts`: `SignatureRole`, `DamageResolution`, `InspectionSessionPayload` (marks, culpritEmployeeId, culpritNote, signatures {role,name,dataUrl}, estimate, estimateNote), Row-типы.
- [x] `src/lib/fleet/damage-sessions.ts` (+тесты): `hasRequiredSignatures` (driver+inspector), `openMarks(rows, closedIds)`, `parseSignatureDataUrl` (data:image/png;base64 → Buffer|null, лимит 200KB).
- [x] `src/lib/email/damage-report.ts` (+тест на структуру): `inspectionReportHtml(locale, data)`, `repairReportHtml(locale, data)` + темы — как в прототипе.

### Task 3: i18n (~35 ключей × 6)
- [x] Шаги мастера, виновник («не установлен»), роли подписей, «подписано/очистить», оценка, ремонт (резолюции, «провести»), хаб (открытые, история, кнопки), темы/строки письма. Через `npm run i18n:add`, тест паритета.

### Task 4: Server actions
- [x] `submitVehicleInspection(vehicleId, payload)`: гард → валидация меток (Ф1) + `hasRequiredSignatures` → insert inspection (submitted, culprit, estimate) → marks → подписи: upload PNG в `signatures/<org>/<inspection>/<role>.png` + строки → письмо (`damage_report_email`, fire-and-forget) → revalidate.
- [x] `createBodyRepair(vehicleId, {items, note})`: гард → метки принадлежат org/vehicle и открыты → insert repair + items → письмо → revalidate.
- [x] Настройки орг: поле `damage_report_email` (страница настроек, только админ).

### Task 5: UI (порт прототипа)
- [x] `van-damage-inspector.tsx` → режим contролируемого редактора (marks + onChange, без кнопки сохранить) для шага 1.
- [x] `signature-pad.tsx` (канвас, pointer events, dataURL, очистить).
- [x] `damage-hub.tsx`: открытые метки (read-only скетч + список), кнопки, история (осмотры: метки/виновник/оценка/подписи-картинки; ремонты: закрытые метки+резолюции).
- [x] `inspection-wizard.tsx` (4 шага, драйверы из props), `repair-wizard.tsx` (чекбоксы + резолюции).
- [x] `page.tsx`: fetch всех данных (vehicle, drivers, inspections+marks+signatures signed URLs, repairs+items) → хаб.

### Task 6: Верификация
- [x] `test:run` + `lint` + `build`; E2E в браузере: полный мастер с подписями → строки в БД + PNG в Storage; ремонт закрывает метку; история корректна; отсутствие RESEND_API_KEY не ломает сохранение. SQL 043+044 — пользователю для облака.
