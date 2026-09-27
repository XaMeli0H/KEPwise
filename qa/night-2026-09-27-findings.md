## EMPLOYEES — vacations/onboarding/birthdays (ac4054 addendum)
H1 (lead-confirmed by reviewer) employees/[id]/page.tsx:505-521 updateDetails: any card save with balance empty writes vacation_days_adjustment 0 / adjustment_year null (employees.ts:260-263) → vacation balance silently reset. Regression f389f76e 12.09. Fix: pass undefined when balance == null. PROD BUG.
M2 balance input type=number no step → fractional pro-rata (8,33) blocks form submit. Fix step="any".
M3 «⋯ → Добавить отсутствие» shown to hr without scheduling; /scheduling redirects silently.
M4 leave-manager.tsx:56-66 server form end<start → error screen, input lost; no min on end.
M5 question-to-decision DATEV 14.09: hire+leave same year gives more vacation than staying (vacation.ts:180-208).
L6 split hint compares next-year leave to current balance. L7 archived employees in leave form; default first alphabetically. L8 overlapping leaves not checked (double deduction). L9 birthday reminder shows full date incl. year to everyone; 29.02 mismatch. L10 employed_until past but not archived still get birthday/anniversary. L11 leave-delete bare refresh.
## EMPLOYEES — dismissal/archive/move/account (a182ee)
H1 archiveEmployee (personnel.ts:764-899) + dismissal-sweep-server.ts:95-140: dismissed person keeps login & rights (membership is_active untouched). Fix (recommended; owner confirm in morning list): on archive (immediate + nightly) deactivate organization_members for that employee's user in this org via service key after guard + audit; restore does NOT auto-reactivate (admin decides) — or mention. Warning in dismissal form.
M2 after move: employee_documents files under old prefix → delete/replace doc throws Forbidden after row change (orphan, no audit); DSGVO erase misses old-location folders; signed links via user client fail for new-location HR. Fix like sick notes: companyOrgIdsOf path checks, service-key signing after guard, erase all company folders.
M3 after move: linked account lost on card (membership in old org) → «Создать аккаунт» fails «already linked», no unlink. Fix: show «аккаунт в другой локации» + Отвязать.
M4 dismissal/cancel/restore bare refresh & inline server forms on heavy card (Next upgrade + SR) → double dismissal events.
M5 restoreEmployee on DSGVO-erased person → «Gelöschte Person» back in staff, erase marker lost. Fix: refuse + hide button.
L6 restoreEmployee no .select("id"). L7 «Удалить безвозвратно» shown to non-admin editors. L8 cancel scheduled dismissal after move loses employed_until (audit event in old org) — search by entity_id across company. L9 night gap: card shows plain «Уволить» after last day before sweep — show «ожидает архива» + cancel. L10 account actions under read_only throw SubscriptionReadOnlyError to error boundary; unlinkEmployeeAccess lacks targetRefusal/.select; app-guide:91 wrong text about cancel.
Q (owner): briefings don't follow employee move (maybe intended §12 ArbSchG); dismissal «today» archives immediately (matches guide).
L (visual) liquid light style: open handover menus (fleet/cards) translucent, tiles show through.
## OPERATIONS (a8674d)
H1 assignVehicleTour (scheduling.ts:346-360) via assistant propose_assign_tour: guard scheduling|hr but RLS vehicles update = fleet → 0 rows, «Сохранено». Fix .select+fleet guard; Q owner: remove tool (driver is anchor).
H2 complaint delete one tap, no confirm/audit, photos orphaned (complaint-form.tsx:89-99,209; complaints.ts:112-122).
M3 board.ts:171-174 isGone uses archived_at for any date → past weeks show dismissed drivers «уволен», fuel audit period.ts:65 loses days, fines driver suggestion misses. Fix: employed_until for past; archived_at from its date.
M4 hr without scheduling sees «Добавить отпуск» → /scheduling redirects (dup emp M3).
M5 addLeave no overlap check (dup).
M6 empty Tourenplanung texts send to wrong place (tpNoTours/tpAskHr) → link /daily/tours.
M7 createTour duplicate/archived number → generic «Ошибка» (throw Error) — ActionError + offer restore; trim; audit.
M8 complaint errors show «Нет жалоб»; status-form swallows errors; updateComplaint no .select.
M9 single move errTourNumberTaken:6402 → generic error (tError can't parse code:detail) — make tError parse.
M10 wall sheet/Excel print departing Stammfahrer as active, no_owner days unmarked.
M11 bare refresh on board/tours/complaints/leaves.
L12 intern stays «едет с X» after X removed. L13 leave end<start error boundary (dup). L14 archive tour one tap, restore doesn't return driver. L15 /daily/tours read_only says rights not subscription. L16 day ‹/› plain <a> (decision 21.09 Link replace). L17 /scheduling week counts calendar days. L18 complaint stats skip empty months. L19 «С фото» shown without AI key; ai none generic fail. L20 depots counters capped 1000 / 0 without rights. L21 client ids not assertOwned (tours, complaints). L22 «✓ — Не закрыто: 0». L23 complaints UTC today, getRecentParcelNumbers UTC & no readAll, stepped awaits.
## EMPLOYEES — list/card/IDs/docs/dossier (ab605f)
H1 employee photo from phone fails: employee-photo-form.tsx:53-66 → server action body >2mb (next.config.ts:42 bodySizeLimit 2mb), sharp only server-side. Fix: client compressImage + direct Storage upload, pass path.
MH2 move: employee docs/photo files under old prefix (dup a182 M2) — fix via companyOrgIdsOf + service-key signing + erase all folders.
M3 DSGVO anonymize misses employees.email (178) — employee-data.ts:180-205 add email "" + test over personal columns.
M4 removeEmployeeFile (personnel.ts:184-194): path from row, fleet edit can rewrite file_path via PostgREST → service key deletes others' docs or Krankenschein. Fix: isOwnedObjectPath(path, `${org}/employee-docs/${row.employee_id}/`), drop sick-notes branch. SECURITY.
M5 dossier/card timeline filter fines/accidents/handovers by employee's org → lost after vehicle move; read across companyOrgIds by driver_id.
LM6 discardUploadedEmployeeFile: doc refs checked only current org; no module rights (dup).
LM7 «Удалить безвозвратно» visible to non-admin (dup); export blocked in read_only & error swallowed.
LM8 /reports/employee for «reports only» shows form but every download 403 — explain instead.
L9 restoreEmployee no .select; restore of «Gelöschte Person» (dup).
L10 no reminders for employee documents (Führerschein, contract) — only vehicle_documents; list labels expired docs «Скоро истекает».
L11 card listUsers perPage 1000 per admin view (perf + truncation); getMoveHistory stepped.
L12 throw new Error in page.tsx:526, employees.ts:285 (+no .select, no server validation IBAN/SV/Steuer-ID), personnel.ts:156,193,213,980, employee-photo.ts:84 → ActionError; guard doesn't scan page.tsx.
L13 bare refresh document-delete-button / employee-dismissal (Next upgrade).
## INFRA (ae9024)
H1 = fuel H1 recalc_fuel_invoice — REPRODUCED cross-tenant: user of Demo Nord deleted GLS Pilot manual total (rollback). PRIORITY #1 for migration 187 (morning with 186). Fix: org + current_user_can_edit_module check inside; delete only when source='invoice_pdf'; or revoke from authenticated & call via checked path.
M2 subscriptions-sweep route.ts:95-105 trailersOk ignores errors arrays / sickNotes errors count; catch branch lacks sickNotes → green while failing.
M3 nightly cron order: telematics first w/o budget; Reveal/Geotab fetch w/o timeout → maxDuration kill skips subscriptions sweep, dismissals, sick-note sweep, recordCronRun; load page doesn't flag stale run. Fix: subscriptions first, timeouts, telematics budget 240s, stale >26h red.
L4 suggest_replacement_vehicle SECDEF no member check (uuid leak) — add current_user_is_active_member. L5 account_confined_to_company SECDEF callable by authenticated — revoke.
L6 KEPgeo positions cron: budget check only before firm; last firms starve; no recordCronRun/401 logging.
L7 (app)/layout.tsx:84-90 reads all active employees each navigation for birthdays, no readAll (>1000 lost) → SQL month/day filter or RPC.
L8 getSessionContext depot: 3 steps, parallelize depots query with head.
L9 storage «org members upload» any member incl read_only can upload to documents/*, damage-photos, vehicle-photos, invoices; no size/mime limits on those buckets.
L10 Q owner: bucket «reports» (HTML handover/damage acts with signatures) readable by any member.
L11 addAccidentPhoto at 100 photos deletes given path via service key without checking a row references it → can delete live/embedded photo file. Fix check accident_photos.file_path.
L12 conventions: updated_at without trigger (fuel_card_pins, organization_secrets, platform_secrets, platform_ai_models); missing org-first indexes on small tables; src/middleware.ts deprecated → proxy (Next 16).
## FLEET (a785b4)
H1 vehicle document & insurance files >2MB fail (bodySizeLimit 2mb; UI promises 15MB) — vehicle-documents.ts, vehicle-documents-section.tsx:73-87/143-158, insurance.ts:19,222, policy-files.tsx:71. Fix: client compress + direct Storage upload, pass file_path. (Same root as employee photo H1 — one shared uploader.)
H2 archiveVehicle keeps assigned_employee_id; restoreVehicle → unique index crash (throw Error) or silent driver return without assignment row. Fix: null driver on restore (or syncVehicleAssignment), ActionError.
M1 inspections: no delete/void UI, no date validation (future year hides «нужен обход»). Fix server date ≤ todayIn + void with reason.
M2 «Машина сломалась» shown to fleet edit without maintenance → Forbidden. M3 «Ремонты» tab shows «нет» without maintenance right + getVehicleRepairs loads all org repairs (perf).
M4 «Вернуть в парк» visible to view-only/read_only; error uncaught.
M5 vehicle form status bypasses status events; odometer: no MAX_ODOMETER in create/update/recordOdometer; downward correction adds point; recordOdometer throw Error.
M6 done tasks disappear forever; delete task no confirm.
M7 damage page & printed act times in UTC (Intl without timeZone).
M8 signed damage acts inaccessible for view-only / read_only (handover-report is open) — defect or Q owner.
M9 perf: fleet card ~9 stepped awaits; getVehicleHistory reads all odometer points no order/readAll (nightly telematics points flood, 1000 cap); damage page per-item createSignedUrl.
M10 bare refresh (Next upgrade).
L1 UTC .slice(0,10) in handover-history.ts:77, history.ts:43,187; archived date raw ISO fleet/page.tsx:291. L2 archived vehicle card no badge, status editable. L3 menu shows Обход/История to workshop-only. L4 createBodyRepair repair dup silently refused / orphan on items error. L5 replaceDriverVehicle doesn't verify ?archived is archived. L6 raw Postgres errors as codes. L7 i18n: «Запчасти», «Поломка / Breakdown», raw ISO task due, english notification. L8 /inspection summary no readAll. L9 vehiclesWithReadingThisMonth error → empty set.
Q owner: archive/delete removes driver without return act/signature/odometer.
## PLATFORM/ACCESS (a86315)
H1 switchCompany: person with membership only in a depot of company B → cookie = head id → resolveActiveOrg drops it → stays in A silently. Fix: set cookie to first own membership in chosen company (head if member else first depot) + test. (v0.45.1 header switcher affected!)
H2 Q owner: 2FA code at login only enforced in layout; no aal checks in RLS/actions → password alone gives aal1 API access (platform = all firms). Decision 20.09 «рекомендация». Present as risk.
M3 changeOwnEmail no re-auth/aal2/old-address mail; changeOwnPassword skips old password check when Turnstile on; setInitialPassword from any session.
M4 read_only enforced only in app; PostgREST direct writes allowed — org_can_write in policies (bigger).
M5 invite link: establishInviteSession result ignored → expired link shows form; if someone else logged in, sets THEIR password. Fix: error screen.
M6 disabled/no-membership account login loops to empty form → message + logout.
M7 no audit for team.ts access changes (rights, login email, 2FA reset, delete/disable) and platform setOwnerEmail/resendOwnerInvite.
M8 listUsers perPage 200 in team/settings; isEmailInCompany perPage 1000 → wrong branch may rewrite rights. Use getUserById / findUserIdByEmail.
L9 perf: team N+1 profiles; /platform ~8 stepped awaits. L10 fail-open deletion when others query errors; deleteOrganization doesn't exclude platform admins. L11 briefing template upload 20MB promised vs 4.5MB Vercel body → signed upload URL. L12 observer can switch depot from /tools (no enter_org log). L13 requestSupportAccess reads depot flag not head; banner lookup by active org. L14 raw GoTrue english messages; Error instead of ActionError in ownership.ts, markFeedbackHandled. L15 bare refresh /settings 2FA, /platform templates. Cloud: ADMIN_HOST unset? (rate limit & host split inactive).
## INCIDENTS/COMPLIANCE/WORKSHOP (a86ca2)
H1 file >2MB uploads fail: fine-form.tsx:85-100, fine-files.tsx:66-72, nachweis-menu.tsx:177 (server action body). SAME ROOT as fleet H1 / employee photo — shared direct-to-Storage uploader.
H2 move_vehicle_to_location moves workshop_movements (stock consumption) to new org; stock item stays → old depot stock grows back; ai.workshop_stock differs. Fix: stop moving workshop_movements (next migration redefining function) + repair moved rows back to item's org.
M3 accident occurred_at not editable; future date allowed; setAccidentDates refuses insurer date. Fix: edit before report/signatures + audit; refuse future.
M4 UVV «Mängel» counted as passed (workshop/query.ts:198-205, equipment-section:119, reminders 1030-1055) → deadline moves, reminder silenced.
M5 /workshop «Ремонты» link → /fleet which maintenance-only can't open → silent bounce.
M6 after vehicle move: fine files & Unfallbericht PDF signed with user client → no link for new-depot users; use incidentsPhotoUrls approach.
M7 workshop stock list movements without readAll (1000 cap) & equipment checks.
M8 bare refresh accident/fine/briefing/marktzugang (Next upgrade).
L: stock negative w/o warning, 0.5 step for pieces; workshop refusals silent, raw DB errors, update w/o .select; UTC today in warranty/equipment; hardcoded «Werksgarantie/Wartungspaket» (query.ts:269); throw Error in fines.ts/accidents.ts:505,921; updateFine/setFineStatusDate update without voided_at filter; addMaDocument row left on upload fail; delete briefing draft & fine file no confirm; signParticipant fixed path upsert:false blocks re-sign; «Добавить машину» → /fleet/new for incidents-only.
Q owner: Nachweis export requires compliance edit + active subscription (read_only can't download proof).
## IMPORT/ASSISTANT/REMINDERS/REPORTS (a92a1d)
H1 import update branch drops employees.email (import.ts:188-228) — add + test field-set parity with employeeValues.
H2 import update branch ignores vehicles tuv_until (import.ts:582-625) — saveTuv like saveWarranty with archive snapshot.
M3 import update branch ignores tour & driver_ref; export tourByEmployee keeps one tour; ensureTours creates orphan tours from update rows.
M4 reminders getReminders ~25 stepped awaits, re-reads org/vehicles, loads all complaints/stock movements/briefing participants; badge polls each minute → pass tz/parent from session, waves, filter unresolved complaints in SQL.
M5 «с третьего дня» texts vs code 4th day: app-guide 57/1182, tools.ts:440, whatsNew5 ×6, CHANGELOG v0.45.1 → «с четвёртого дня» (dup).
M6 app-guide.ts 1527/1551-1553/1697 contradict header switcher (27.09).
M7 assistant list_reminders tied to fleet module (tools.ts:144) → HR can't ask; returns whole org feed vs routed bell.
M8 CHANGELOG/whatsNew v0.45.1 miss 27.09 items: header location switch, card History & ⋯ menu, fleet damages button removal, KEPgeo sheet/tabs, plate picker.
M9 import rollback update without .select → false «restored» count.
L: getInspectionOverview without tz (query.ts:781); /reminders history date slice UTC; employee dossier prints card label (removed 21.09); dossier vehicles filter by employee org; vehicle dossier timeline only first handover signature, company signer unlabeled; robots.ts outdated disallow list; site.ts default kepwise.vercel.app; hidden pricing copy «30 Tage kostenlos testen» (landing rule risk).
Q owner: vehicle dossier lacks accidents & fines sections; Nachweis export edit-only.
## MANUAL FUEL second opinion (a66a73) — confirms a9ff37 H1/M2/M4/M5/M6 + adds:
H5 Q owner (decision 31): handover act odometer typo can't be corrected (max-trigger, handover points unvoidable); handover ceiling 5_000_000 ≠ MAX_ODOMETER; wizard prefills current_odometer (conflicts «подсказка, а не подстановка» 169). Suggest: ceiling = MAX_ODOMETER, jump warning, correction point with fleet right lowering counter (ties into CAN spec anchor/correction).
M1 current-month fuel row writes point at month end (future) → overrides later real readings; future months accepted. Fix: current month → moment of entry; forbid future months.
M3 fuel export & vehicle fuel page drop archived vehicles (HGB completeness).
M4 card registry «перерасход» (card norm, >0) vs /fuel anomaly (vehicle norm + tolerance) disagree; last month fact uses CURRENT holder's vehicle.
M5 perf: registry reads whole odometer journal & all transactions; /fuel pointsSinceMonth min over all vehicles incl archived.
M6 card norm/limit 0 → generic «Ошибка» (check >0).
L1 deleteFuelEntry no .select; update before=null silent. L2 edit row without odometer sends 0. L3 assistant fuel units & UTC window. L4 /fuel latest metric may be 2 years old unlabeled. L5 limit bar hidden when metricsApply false though limit independent. L6 bare refresh. L7 Q owner: resetFuelData leaves manual odometer points.
## FUEL STATEMENTS second opinion (a50c68) — confirms a27743 + adds:
+ fuel_invoice_parts grant insert/update/delete to authenticated w/o guard → forged doc parts (sent to 187 agent).
M4 invoice rows everywhere «без цены»: list/card use net_amount not doc_net_amount; A10 fires per invoice row; export & analytics ignore doc_* → one «line net» function (doc_net_amount ?? net_amount); A10 skip when doc_statement_id.
M6 neighbouring half findings stale after import/void/relink (consumption intervals cross 15th) → recompute adjacent halves.
M7 delete_fuel_statement refusal too broad (counts reviewed K/A2/A9 unrelated findings) → restrict to litre rules & statement's cards/vehicles. (Q decision 158)
M8 perf: each card handover triggers full org recompute (cards.ts:32-43) → scope by card.
L11 invoice period from earliest line → stray 31.08 line moves September invoice to August half.
L (KEPgeo) depot empty map text says «wechsle den Standort oben in der Kopfzeile» but header hidden on /kepgeo → change text (switch via header on other pages / Инструменты).
## EMPLOYEES remainder (a200de) — confirms vacation reset H1, email/photo/move docs, etc. + NEW:
H2 DSGVO erase fails for anyone in a briefing sheet: mustKeepRow (employee-data.ts:148) ignores staff_briefing_participants.employee_id & staff_briefings.hire_employee_id (on delete restrict 153/155) → «Ошибка», erase not done. Also fuel_card_handovers.employee_id on delete set null wipes «кому выдали» in append-only journal → include in mustKeepRow.
H3+ old employee photos orphaned (delete via user client, bucket delete admin-only); erase doesn't clean employees/<id>/.
H4 audit_log readable by all active members + platform (policy 116 member_org_ids) → sick leave dates, dismissal reasons, deleted file paths leak (contradicts 038 & decision 20.09). Q owner + recommended fix: admins or per-entity module.
M9 employee document expiry not in reminders at all; app-guide promises it.
M12 DSGVO art.15 export incomplete (no handovers, cards, briefings, fines, accidents, tours, files, photos), silent failure, hidden in read_only.
L17 onboarding item usage count 0 for checklist-only right. L21 pl «21 rok/31 rok» → «lat». L22 renewed document: old expired one keeps «Внимание» forever.
Q owner: dismissal «today» immediate archive vs nightly.
## CONSOLIDATION TODO (after all waves)
- /platform/stats/load: show last NIGHTLY run by detail.job filter (minute kepgeo-positions failures must not displace it).
- i18n: re-run keys-exist; restore keys lost by concurrent i18n:add; remove dead keys kgNoPointsHere etc.
- qa debt lists (unbounded-select, utc-dates, delete-result, list-prefetch, event-labels) — update after waves.
- render.test / client-bundle timeouts under load — rerun isolated.
- proxy.ts (middleware rename) — verify on prod build (auth redirects, admin host, rate limit).
- Local Telematic: room 69 left disabled with one unrevoked key (test artifact).
- After deploy: verify server-side password check (verify-password.ts) works on cloud (service key new format sb_secret_ vs captcha) — else fallback «вошёл <10 мин».
- Paper briefing scans still via server action (2MB limit, honest text) → migrate to direct uploader.
- Migration 190 restrictive INSERT policy on documents: guard-review that ALL existing client upload paths still work (sick-notes, employee-docs, incidents/accidents photos, incidents fines, complaints, briefings materials/scans, marktzugang, insurance, vehicle folders, employees photos) per role.
- Dev server :3317 (PID 10614) left running by uploads agent — stop at the end.
## FINAL QA (release candidate) — empty states (a74d3a)
F-E1 equipment-section.tsx:122-126 new equipment with UVV interval & no checks shows «проверки не требуются» next to «Нужна первая проверка» → text «Проверок ещё не было — запиши первую». (high)
F-E2 KEPgeo tabs events/zones/reports when !status.connected show bare error, zones «Повторить» & «Новая зона» → same not-connected card as Машины with link, no retry/new zone. (medium)
F-E3 events empty with no trackers says «спокойный день» → «Трекеров пока нет» when vehicles.length===0. (low)
## FINAL QA — undo (ad8ac9)
F-U1 Q OWNER: date-order rule (189/195) + no void of card handover → a wrong later date (default today) blocks recording the real earlier handover; fuel of those days misattributed forever. Proposal: «аннулировать запись передачи с причиной» (admin, append-only voided_* like odometer points; resolver ignores voided) — needs migration; decide in the morning.
F-U2 archive vehicle without replacement now clears driver; confirm text doesn't say it; restore returns without driver → add cost to archiveVehicleConfirm + restore hint. (fix)
F-U3 setTourActive archive payload {} → include removed employee_id. (fix)
## FINAL QA — rights (a7dbe0)
F-R1 REGRESSION: «Авто сломалось» for maintenance edit WITHOUT fleet → repair created but vehicle status unchanged (vehicles update RLS fleet-only, 0 rows silent), no status event. fleet/[id]/page.tsx ~644, maintenance.ts:447-470, startRepairWork 197-216. Fix: show form only with maint+fleet edit; maintenance-only gets explanation (status by fleet) — or narrow definer function; + check .select in status update. (high)
F-R2 employees/[id]/page.tsx:172 canManageAccess = isAdmin without canWrite → read_only admin sees access buttons, team.ts requireAdmin throws SubscriptionReadOnlyError into error boundary (employee-access-section start()). Fix: canManage = isAdmin && canWrite + actions return {ok:false} for read_only.

## ФИНАЛ (28.09 ~03:45)

Финальная волна закрыла F-E1..3, F-U2, F-U3, F-R1, F-R2, T1–T5 (сторож `src/lib/qa/final-rc-sep27.test.ts`).
migration-guard по 196 нашёл блокер: старые дубли правки месячной строки и сироты удалённых строк оставались
живыми в будущем. 196 переписана: три группы (перенос / дубль / сирота), правило не зависит от даты применения,
пробег машины защищён от опускания триггером 157, lock_timeout. Проверено на синтетике + идемпотентность.
Не сделано: бумажные сканы инструктажа через прямой загрузчик (нужна политика бакета signatures).
Итог: db:reset с нуля, 3758 тестов, qa:grants/qa:rls, tsc, lint (0 ошибок), build — зелёные.
Пакет облака: ~/Desktop/kepwise-migrations-186-196.sql.
