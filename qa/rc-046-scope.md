# Релиз-кандидат v0.46.0 — что изменилось после ночного аудита (28.09, для ревьюеров)

Ночной аудит 27→28.09 уже проверен (qa/night-2026-09-27-findings.md). НОВОЕ за 28.09, проверять его:

1. Доступ (миграция 197): уволенный теряет вход в фирму (archiveEmployee, dismissal-sweep-server.ts,
   src/lib/personnel/dismissal-access-server.ts, close_access_on_dismissal); audit_log читают только админы
   (admin_org_ids), остальные — через audit_entity_events / src/lib/audit/entity-events.ts;
   2FA: при enrolled factor и aal1 getSessionContext = null (src/lib/auth/session.ts, /login/2fa);
   Marktzugang в read_only (MaReadOnlyNotice); акт повреждений по праву просмотра (DamageHub readOnly,
   fleet/[id]/damage/report/[reportId]/route.ts).
2. Топливные карты (198): перенос карты между депо (move_fuel_card_to_location, card-move-form.tsx),
   отмена передачи с причиной (void_fuel_card_handover, card-void-form.tsx, триггер неизменности),
   «Обнулить топливо» аннулирует точки строк (src/lib/fuel/reset-points.ts, platform.ts).
3. Досье машины: ДТП и штрафы (src/lib/reports/vehicle/*); журнал команд KEPgeo едет с машиной (199);
   комната KEPgeo по имени фирмы (platform-kepgeo.ts, kepgeo-connect.ts); next.config agentRules:false.
4. Выписка Hoyer ищет карту по всей компании (201: fuel_resolve_context, fuel_card_refuels;
   src/lib/fuel-audit/query.ts, resolve.ts, recompute-server.ts; src/lib/cards/query.ts).
5. Миграция 196 переписана (точки пробега месячных строк: перенос/дубль/сирота).
6. В РАБОТЕ, НЕ ПРОВЕРЯТЬ: переделка инструктажей (src/lib/briefings/*, compliance-management/briefings,
   миграция 200) — её проверим отдельно после готовности.

Решения владельца — qa/decisions.md «Решения владельца 28.09». Не поднимать как находку то, что там решено.
