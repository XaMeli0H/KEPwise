# PQ-KEP v2 · Этап 5 «Уведомления § 2a SchwarzArbG» — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Письменное уведомление работника об Ausweismitführungspflicht (§ 2a SchwarzArbG): печатный документ, append-only журнал вручений с файлом-снапшотом, покрытие «уведомлено X из Y водителей» в готовности, на `/pqkep` и в Ampel-сводке отчёта.

**Architecture:** Таблица `employee_ausweis_notices` уже в миграции 070 (append-only: select+insert, без update/delete). Документ — печатный HTML по паттерну `pqkep-report-html.ts` (немецкий юридический текст + подписи). Флоу: в карточке сотрудника (секция документов, только водители) кнопка «Открыть уведомление» (route, печать) и форма «Зафиксировать вручение» (server action: журнал + HTML-снапшот в бакет `documents` под `<org>/pq-notices/<employee>/...`). Работник считается уведомлённым при ≥1 записи журнала. Новых миграций нет.

**Конвенции:** локальные коммиты БЕЗ push; трейлер `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; i18n через `npm run i18n:add`; проверки `npx tsc --noEmit && npm run lint && npm run test:run`.

---

### Task 1: Документ уведомления + роут + действие «зафиксировать» + карточка

**Files:**
- Create: `src/lib/report/ausweis-notice-html.ts` (чистый билдер)
- Create: `src/app/(app)/employees/[id]/ausweis-notice/route.ts` (GET, печатная страница)
- Modify: `src/lib/actions/personnel.ts` — `recordAusweisNotice`
- Modify: `src/app/(app)/employees/[id]/page.tsx` — блок § 2a в секции документов (только для `is_driver`)

- [ ] **Step 1: Билдер** `renderAusweisNoticeHtml(input: { orgName: string; orgAddress: string; employeeName: string; date: string }): string` — самодостаточный печатный HTML (стили/`@media print`/`.noprint`-кнопка Drucken по паттерну pqkep-report-html, одна страница A4, светлая, строгая). Немецкий текст (константа в билдере):

```
Titel: "Hinweis auf die Mitführungs- und Vorlagepflicht des Ausweises (§ 2a SchwarzArbG)"

Absätze:
1. "Sehr geehrte/r <employeeName>," 
2. "hiermit weisen wir Sie gemäß § 2a Abs. 2 Satz 1 des Gesetzes zur Bekämpfung der
   Schwarzarbeit und illegalen Beschäftigung (SchwarzArbG) nachweislich auf Ihre
   gesetzliche Verpflichtung hin, bei der Erbringung von Dienst- oder Werkleistungen
   Ihren Personalausweis, Pass, Passersatz oder Ausweisersatz mitzuführen und den
   Behörden der Zollverwaltung auf Verlangen vorzulegen (§ 2a Abs. 1 SchwarzArbG)."
3. "Diese Pflicht gilt während der gesamten Tätigkeit in der Kurier-, Express- und
   Paketbranche. Ein Verstoß kann als Ordnungswidrigkeit mit einer Geldbuße geahndet
   werden (§ 8 Abs. 2 Nr. 1a SchwarzArbG)."
4. "Bitte bestätigen Sie den Erhalt dieses Hinweises mit Ihrer Unterschrift. Dieser
   Hinweis wird gemäß § 2a Abs. 2 Satz 2 SchwarzArbG für die Dauer der Erbringung
   der Dienst- oder Werkleistungen aufbewahrt."

Блок подписей: две линии — "Ort, Datum · Arbeitgeber (<orgName>)" и
"Ort, Datum · Arbeitnehmer/in (<employeeName>)". Подвал: "Erstellt mit KEPwise am <date> · <orgName>, <orgAddress>".
```

- [ ] **Step 2: Роут** GET `/employees/[id]/ausweis-notice`: гард — `getSessionContext` + (`isAdmin || hasModuleAccess("hr") || hasModuleAccess("compliance")`)→ иначе 403; сотрудник по id в своей организации (404 иначе); orgAddress — из `pq_company_profiles` (street+plz+city; пусто → только имя организации); `?download=1` → attachment `ausweis-hinweis-<фамилия>-<дата>.html`.

- [ ] **Step 3: Action** в `personnel.ts` (гард `requirePersonnelAccess` существующий):

```ts
export async function recordAusweisNotice(input: { employee_id: string }) {
  // 1) сотрудник своей организации (assertOwned)
  // 2) сгенерировать HTML тем же билдером (данные как в роуте), Buffer из строки
  // 3) upload в бакет documents: `${orgId}/pq-notices/${employee_id}/${Date.now()}-hinweis.html`,
  //    upsert:false; при ошибке — throw (запись журнала БЕЗ файла не создаём)
  // 4) insert employee_ausweis_notices { organization_id, employee_id,
  //    notified_on: today(YYYY-MM-DD), notified_by: session.userId, file_path }
  // 5) recordAuditEvent (entityType "employee_ausweis_notice", action "created")
  // 6) revalidatePath карточки, /pqkep, /pqkep/report не нужен (route не кэшируется)
}
```

- [ ] **Step 4: Карточка сотрудника** — в секции документов, только если `e.is_driver`: подзаголовок «§ 2a SchwarzArbG», список записей журнала (дата + ссылка на файл через signed URL; выборка журнала в page.tsx рядом с documents), кнопка-ссылка «Открыть уведомление» → route (target _blank), и (canEdit) форма с SubmitButton «Зафиксировать вручение» → `recordAusweisNotice`. Если записей нет — жёлтый бейдж «не уведомлён».

- [ ] **Step 5: i18n** (6 локалей):

```bash
npm run i18n:add -- ausweisNoticeTitle "Hinweis § 2a SchwarzArbG" "Уведомление § 2a SchwarzArbG" "Notificare § 2a SchwarzArbG" "Notice § 2a SchwarzArbG" "Bildirim § 2a SchwarzArbG" "Pouczenie § 2a SchwarzArbG"
npm run i18n:add -- ausweisNoticeOpen "Hinweis öffnen (Druck)" "Открыть уведомление (печать)" "Deschide notificarea (tipar)" "Open notice (print)" "Bildirimi aç (yazdır)" "Otwórz pouczenie (druk)"
npm run i18n:add -- ausweisNoticeRecord "Aushändigung dokumentieren" "Зафиксировать вручение" "Documentează înmânarea" "Record handover" "Teslimi kaydet" "Udokumentuj wręczenie"
npm run i18n:add -- ausweisNoticeNone "Nicht dokumentiert" "Не уведомлён" "Nedocumentat" "Not documented" "Belgelenmedi" "Nieudokumentowane"
npm run i18n:add -- ausweisNoticeAt "Dokumentiert am {date}" "Зафиксировано {date}" "Documentat la {date}" "Documented on {date}" "{date} tarihinde kaydedildi" "Udokumentowano {date}"
npm run i18n:add -- pqTaskNotices "{count} Fahrer ohne § 2a-Hinweis" "{count} водителей без § 2a-уведомления" "{count} șoferi fără notificare § 2a" "{count} drivers without § 2a notice" "{count} sürücüde § 2a bildirimi yok" "{count} kierowców bez pouczenia § 2a"
npm run i18n:add -- pqNoticesSection "Hinweise § 2a" "Уведомления § 2a" "Notificări § 2a" "§ 2a notices" "§ 2a bildirimleri" "Pouczenia § 2a"
npm run i18n:add -- pqNoticesCount "{done} von {total} Fahrern" "{done} из {total} водителей" "{done} din {total} șoferi" "{done} of {total} drivers" "{done}/{total} sürücü" "{done} z {total} kierowców"
```

- [ ] **Step 6:** tsc/lint/test:run; живой smoke (dev :3000, eval): карточка водителя → «Открыть уведомление» рендерит документ; «Зафиксировать вручение» создаёт запись с датой и ссылкой на файл; повторное фиксирование добавляет вторую запись (append-only). Прибраться. Commit: `feat(pqkep): уведомление § 2a — документ, журнал вручений, карточка сотрудника`.

---

### Task 2: Покрытие в готовности, на /pqkep и в отчёте

**Files:**
- Modify: `src/lib/pqkep/readiness.ts` (+ поле noticesCoverage) + `readiness.test.ts`
- Modify: `src/lib/pqkep/query.ts` или `src/lib/report/pqkep-report-data.ts` — счётчик покрытия
- Modify: `src/app/(app)/pqkep/page.tsx` — строка секции «Уведомления § 2a: X из Y»
- Modify: `src/lib/report/pqkep-report-html.ts` (+ заметка § 2a на стр. 2) + `pqkep-report-html.test.ts`

- [ ] **Step 1: readiness.** В `ReadinessInput` добавить `noticesCoverage: { notified: number; drivers: number }`; чек-пункт: pass если `drivers === 0 || notified >= drivers`; фейл → yellow-задача `{ key: "ausweis-notices", labelKey: "pqTaskNotices", count: drivers - notified, href: "/employees" }`. `buildReadinessInput` — новый аргумент. Тесты: обновить фикстуры (total станет 15) + 2 новых кейса (покрыто/не покрыто).
- [ ] **Step 2: счётчик.** Запрос: активные водители (id) + `employee_ausweis_notices.employee_id` организации (select distinct) → notified = число водителей с ≥1 записью. Добавить в места сборки ReadinessInput (страница /pqkep и pqkep-report-data) — единым хелпером в query.ts (`getAusweisNoticeCoverage(orgId)`), ошибки не глотать.
- [ ] **Step 3: /pqkep.** В «Разделы» строка `pqNoticesSection` со значением `pqNoticesCount {done} {total}` (✓ зелёный при полном покрытии, жёлтый бейдж иначе; href — `/employees`).
- [ ] **Step 4: отчёт.** В билдер — опциональное поле данных `noticesCoverage`; на стр. 2 после «Sofort handeln» заметка (как в утверждённом макете): `§ 2a SchwarzArbG (Ausweismitführungspflicht): schriftliche Mitarbeiter-Hinweise dokumentiert für <notified> von <drivers> Fahrern.` — рендерить всегда при наличии поля. Тест «НЕТ § 2a» ИЗМЕНИТЬ на противоположный (есть заметка с числами из фикстуры) + кейс drivers=0 («…für 0 von 0…» не рендерить заметку вовсе — решение: при drivers===0 блок скрывать).
- [ ] **Step 5:** Excel: в лист Bereitschaft строка попадёт автоматически через readiness.tasks; в лист Fahrer добавить строку покрытия `[pqNoticesSection, pqNoticesCount(...)]` — мелочь в route экспорта.
- [ ] **Step 6:** tsc/lint/test:run; живой smoke: зафиксировать вручение одному водителю → на /pqkep секция «1 из 15», в отчёте заметка «für 1 von 15 Fahrern», задача «14 водителей без § 2a» в готовности (percent пересчитался). Прибраться. Commit: `feat(pqkep): покрытие § 2a в готовности, на /pqkep и в отчёте`.

---

### Task 3: Seed + финал этапа

- [ ] Seed: в PQ-блоке `scripts/seed-pilot.ts` — записи журнала для ~80% водителей (идемпотентно: гард по существованию записей org; file_path null допустим в сиде — проверь, что UI это переживает: ссылка не рендерится). `npm run db:reset && npm run seed && npm run seed` — без дублей.
- [ ] `npm run lint && npm run test:run && npm run build` — зелёные.
- [ ] Commit: `feat(seed): § 2a-уведомления для большинства водителей (демо-покрытие)`.
