-- 289 — форма пути файла в базе: ограничение на каждую колонку, где лежит путь в Storage.
--
-- Зачем (проверка безопасности 12.11, решение владельца 13.11, docs/OPEN.md строка 68).
-- Около тридцати колонок хранят путь объекта в бакете (`file_path`, `signature_path`,
-- `photo_path`, `*_paths` и т.п.), и у большинства формы пути база не проверяла.
-- Сотрудник фирмы с правом записи в такую таблицу мог через PostgREST вписать в строку
-- путь к файлу другого модуля или другой фирмы, а серверный код, который потом подписывает
-- или отдаёт «файл этой строки» (служебным ключом или политикой по модулю), выдал бы его.
-- Образцы подхода: sick_leave_certificates_path_shape (186), accident_photos_path_own (185),
-- import_runs_file_path_shape (110) и два ограничения мастерской (256, 282).
--
-- Что фиксирует каждое ограничение (как у образцов):
--   • первый сегмент — uuid (организация, под чьим префиксом лёг файл);
--   • папка модуля — ровно та, что строит код сегодня;
--   • там, где в строке есть родитель (сотрудник, машина, полис, штраф, ДТП, осмотр,
--     передача, ведомость, вещь, пересчёт, выписка), следующий сегмент — id ЭТОГО родителя:
--     путь чужой сущности или чужого модуля в строку не ляжет;
--   • одно имя в конце из знаков A-Z a-z 0-9 . _ - без вложенных папок, не «.» и не «..».
--
-- Решение про организацию в первом сегменте. Первый сегмент НЕ сверяется с organization_id
-- строки почти нигде: файлы остаются под префиксом того места, где их загрузили, а строка
-- переезжает. Так при переезде машины и сотрудника между локациями (move_vehicle_to_location,
-- move_employee_to_location, последние версии 249 и 270) меняется organization_id строки,
-- а файлы не перекладываются; миграции 209, 230 и 240 поднимали строки реестра Marktzugang,
-- выписок топлива и вещей инвентаря на головную организацию, оставив файлы под префиксом
-- депо. Сверка «первый сегмент = organization_id» сломала бы переезд и легла бы заведомой
-- неправдой на такие строки (так же решены accident_photos и вся ветка переездов).
-- Привязка к organization_id строки поставлена только там, где строка не переезжает и
-- сервер при записи сам требует этот префикс: feedback_messages.photo_paths,
-- staff_briefings.material_path, company_chat_attachments.storage_path.
-- Остаточный риск, сказанный прямо: у колонок без родителя в пути (damage-marks, complaints,
-- warenschaden, ссылки на реестр Marktzugang) защита от чужой фирмы — по-прежнему триггеры
-- (257, 267, 209), политики Storage и гарды server actions; это ограничение лишь не даёт
-- вписать путь другого модуля, вложенную папку, «..» и служебные знаки.
--
-- Особые случаи:
--   • insurance_files.file_path принимает две формы: <орг>/insurance/<полис>/<имя> и прежнюю
--     <орг>/<машина>/<имя> — миграции 100 и 102 перенесли в файлы полисов ссылки на сканы
--     из документов машины, не трогая сами объекты;
--   • fuel_card_handovers.*signature_path — папка карты не привязана к карте строки: при
--     замене карты одна подпись ложится в папку НОВОЙ карты и ссылается из двух строк
--     (старая карта «возврат», новая «выдача», 198);
--   • staff_briefing_participants.signature_path принимает и подпись пальцем, и скан
--     бумажной ведомости (подпапка sheet/);
--   • vehicle_handover_signatures.signature_path принимает две раскладки: нынешнюю
--     <орг>/handover/<передача>/<имя> и прежнюю <орг>/<передача>/<имя> (старые акты; так же
--     пишут сиды и ночной сброс публичного демо — ревью 14.11: строгая форма уронила бы сброс);
--   • vehicle_damage_report_hashes.snapshot_path — <орг>/<осмотр или ремонт>.html, бакет reports;
--   • vehicle_damage_marks.photo_url по имени похожа на ссылку, но хранит путь в damage-photos;
--   • колонки text[] (feedback_messages, complaints, complaint_comments, warenschaden_*):
--     CHECK не умеет подзапросов, поэтому массив склеивается array_to_string через «|»
--     (знака «|» в разрешённых именах нет) и проверяется ОДНИМ разбором «путь(|путь)*»,
--     NULL-элемент склеивается как «<null>» и не проходит. Цена: ограничение видит весь
--     массив целиком, а не элементы по одному, и отказ не говорит, какой элемент плох.
--     Вспомогательной функции нет — у образцов её тоже нет.
--
-- Где ограничение слабее уже стоящей защиты (сказано прямо, ревью 14.11): у
-- fuel_statements.archive_path точный путь уже держит триггер fuel_statements_archive_path_check
-- (230), у подписей ведомостей инструктажа — триггеры 200; здесь CHECK лишь второй слой и
-- закрывает запись мимо триггера. Настоящую привязку дают колонки с id родителя в пути
-- (сотрудник, машина, штраф, ДТП, вещь, осмотр, передача, ведомость) и три привязки к
-- organization_id.
--
-- Блокировки. Добавление ограничения берёт исключительную блокировку таблицы до конца
-- транзакции; таблицы малы, проверка строк — доли секунды. lock_timeout 5 с: если таблицу
-- держит чужая длинная транзакция, миграция откатится целиком — повторить позже. Применять
-- в тихое время (вечер). employees стоит последней.
--
-- Что намеренно НЕ закрыто:
--   • уже стоят ограничения: import_runs, accident_photos, sick_leave_certificates (110, 185,
--     186), workshop_equipment_files и workshop_invoice_files (256, 282);
--   • briefing_templates.storage_path — таблица без политик, пишет только платформа сервисным
--     ключом по собственным колонкам; фирма её строк не правит;
--   • presence.path, usage_events.path, perf_health_samples.path и ma_lists.source_url — это
--     маршрут страницы и внешняя ссылка, а не путь в Storage;
--   • сами объекты в Storage, политики Storage, права и данные не меняются;
--   • вставки через RPC (chat_post_message, inventory_add_signature, переносы между
--     компаниями) уже сверяют префикс внутри функций; ограничение лишь добавляет форму.
--
-- Порядок применения: СНАЧАЛА запрос-проверка
-- (supabase/pre-deploy/2026-11-14-289-file-path-shapes-precheck.sql), который ничего не
-- пишет и показывает по каждой колонке число строк, не подходящих под форму; на чистой базе
-- везде bad_rows = 0. Если где-то не ноль — миграцию не применять, а разобрать форму
-- (старые строки либо переложить, либо расширить шаблон отдельной правкой). Каждое
-- ограничение сначала добавляется not valid, затем проверяется по всем строкам
-- (validate) в той же транзакции: при одной плохой строке откатывается вся миграция.
--
-- Откат: alter table public.<таблица> drop constraint <таблица>_<колонка>_shape;
--
-- Правила SQL Editor (грабли 239): в строках и регулярках нет двойного дефиса и конца
-- блочного комментария.

begin;
set local lock_timeout = '5s';

-- employee_documents.file_path — documents: <орг>/employee-docs/<сотрудник>/<имя>
alter table public.employee_documents
  drop constraint if exists employee_documents_file_path_shape;
alter table public.employee_documents
  add constraint employee_documents_file_path_shape check (
    file_path is null
    or (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/employee-docs/' || employee_id::text || '/[A-Za-z0-9._-]+$')
      and file_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.employee_documents validate constraint employee_documents_file_path_shape;

-- employee_ausweis_notices.file_path — documents (устаревшее, код убран): <орг>/pq-notices/<сотрудник>/<имя>
alter table public.employee_ausweis_notices
  drop constraint if exists employee_ausweis_notices_file_path_shape;
alter table public.employee_ausweis_notices
  add constraint employee_ausweis_notices_file_path_shape check (
    file_path is null
    or (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/pq-notices/' || employee_id::text || '/[A-Za-z0-9._-]+$')
      and file_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.employee_ausweis_notices validate constraint employee_ausweis_notices_file_path_shape;

-- sick_leaves.certificate_path — documents (устаревшая копия пути скана, 182): <орг>/sick-notes/<сотрудник>/<имя>
alter table public.sick_leaves
  drop constraint if exists sick_leaves_certificate_path_shape;
alter table public.sick_leaves
  add constraint sick_leaves_certificate_path_shape check (
    certificate_path is null
    or (
      certificate_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/sick-notes/' || employee_id::text || '/[A-Za-z0-9._-]+$')
      and certificate_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.sick_leaves validate constraint sick_leaves_certificate_path_shape;

-- vehicle_documents.file_path — documents: <орг>/<машина>/<имя>
alter table public.vehicle_documents
  drop constraint if exists vehicle_documents_file_path_shape;
alter table public.vehicle_documents
  add constraint vehicle_documents_file_path_shape check (
    file_path is null
    or (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || vehicle_id::text || '/[A-Za-z0-9._-]+$')
      and file_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.vehicle_documents validate constraint vehicle_documents_file_path_shape;

-- insurance_files.file_path — documents: <орг>/insurance/<полис>/<имя>; прежняя форма <орг>/<машина>/<имя> (скан перенесён из документа машины, 100 и 102)
alter table public.insurance_files
  drop constraint if exists insurance_files_file_path_shape;
alter table public.insurance_files
  add constraint insurance_files_file_path_shape check (
    (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/insurance/' || policy_id::text || '/[A-Za-z0-9._-]+$')
      or file_path ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$'
    )
    and file_path !~ '/\.\.?$'
  ) not valid;
alter table public.insurance_files validate constraint insurance_files_file_path_shape;

-- fine_files.file_path — documents: <орг>/incidents/fines/<штраф>/<имя>
alter table public.fine_files
  drop constraint if exists fine_files_file_path_shape;
alter table public.fine_files
  add constraint fine_files_file_path_shape check (
    file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/incidents/fines/' || fine_id::text || '/[A-Za-z0-9._-]+$')
    and file_path !~ '/\.\.?$'
  ) not valid;
alter table public.fine_files validate constraint fine_files_file_path_shape;

-- accidents.report_path — documents: <орг>/incidents/accidents/<ДТП>/<имя>
alter table public.accidents
  drop constraint if exists accidents_report_path_shape;
alter table public.accidents
  add constraint accidents_report_path_shape check (
    report_path is null
    or (
      report_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/incidents/accidents/' || id::text || '/[A-Za-z0-9._-]+$')
      and report_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.accidents validate constraint accidents_report_path_shape;

-- accident_signatures.signature_path — signatures: <орг>/accidents/<ДТП>/<роль>-<метка>.png
alter table public.accident_signatures
  drop constraint if exists accident_signatures_signature_path_shape;
alter table public.accident_signatures
  add constraint accident_signatures_signature_path_shape check (
    signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/accidents/' || accident_id::text || '/[A-Za-z0-9._-]+$')
    and signature_path !~ '/\.\.?$'
  ) not valid;
alter table public.accident_signatures validate constraint accident_signatures_signature_path_shape;

-- vehicle_damage_signatures.signature_path — signatures: <орг>/<осмотр>/<роль>.png
alter table public.vehicle_damage_signatures
  drop constraint if exists vehicle_damage_signatures_signature_path_shape;
alter table public.vehicle_damage_signatures
  add constraint vehicle_damage_signatures_signature_path_shape check (
    signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || inspection_id::text || '/[A-Za-z0-9._-]+$')
    and signature_path !~ '/\.\.?$'
  ) not valid;
alter table public.vehicle_damage_signatures validate constraint vehicle_damage_signatures_signature_path_shape;

-- vehicle_handover_signatures.signature_path — signatures: <орг>/handover/<передача>/<роль>.png;
-- прежняя раскладка <орг>/<передача>/<роль>.png — у старых актов и у сидов (её же знает политика
-- чтения 287). Обе привязаны к id передачи.
alter table public.vehicle_handover_signatures
  drop constraint if exists vehicle_handover_signatures_signature_path_shape;
alter table public.vehicle_handover_signatures
  add constraint vehicle_handover_signatures_signature_path_shape check (
    signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(handover/)?' || handover_id::text || '/[A-Za-z0-9._-]+$')
    and signature_path !~ '/\.\.?$'
  ) not valid;
alter table public.vehicle_handover_signatures validate constraint vehicle_handover_signatures_signature_path_shape;

-- vehicle_handover_photos.photo_path — damage-photos: <орг>/damage-marks/<имя>
alter table public.vehicle_handover_photos
  drop constraint if exists vehicle_handover_photos_photo_path_shape;
alter table public.vehicle_handover_photos
  add constraint vehicle_handover_photos_photo_path_shape check (
    photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/damage-marks/[A-Za-z0-9._-]+$')
    and photo_path !~ '/\.\.?$'
  ) not valid;
alter table public.vehicle_handover_photos validate constraint vehicle_handover_photos_photo_path_shape;

-- vehicle_damage_marks.photo_url — damage-photos: <орг>/damage-marks/<имя> (несмотря на имя колонки, это путь, не ссылка)
alter table public.vehicle_damage_marks
  drop constraint if exists vehicle_damage_marks_photo_url_shape;
alter table public.vehicle_damage_marks
  add constraint vehicle_damage_marks_photo_url_shape check (
    photo_url is null
    or (
      photo_url ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/damage-marks/[A-Za-z0-9._-]+$')
      and photo_url !~ '/\.\.?$'
    )
  ) not valid;
alter table public.vehicle_damage_marks validate constraint vehicle_damage_marks_photo_url_shape;

-- vehicle_damage_report_hashes.snapshot_path — reports: <орг>/<осмотр или ремонт>.html
alter table public.vehicle_damage_report_hashes
  drop constraint if exists vehicle_damage_report_hashes_snapshot_path_shape;
alter table public.vehicle_damage_report_hashes
  add constraint vehicle_damage_report_hashes_snapshot_path_shape check (
    snapshot_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || coalesce(inspection_id, repair_id)::text || '\.html$')
    and snapshot_path !~ '/\.\.?$'
  ) not valid;
alter table public.vehicle_damage_report_hashes validate constraint vehicle_damage_report_hashes_snapshot_path_shape;

-- staff_briefings.material_path — documents: <орг>/briefings/<имя>
alter table public.staff_briefings
  drop constraint if exists staff_briefings_material_path_shape;
alter table public.staff_briefings
  add constraint staff_briefings_material_path_shape check (
    material_path is null
    or (
      material_path ~ ('^' || organization_id::text || '/briefings/[A-Za-z0-9._-]+$')
      and material_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.staff_briefings validate constraint staff_briefings_material_path_shape;

-- staff_briefings.instructor_signature_path — signatures: <орг>/briefing/<ведомость>/instructor-<метка>.png
alter table public.staff_briefings
  drop constraint if exists staff_briefings_instructor_signature_path_shape;
alter table public.staff_briefings
  add constraint staff_briefings_instructor_signature_path_shape check (
    instructor_signature_path is null
    or (
      instructor_signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/briefing/' || id::text || '/[A-Za-z0-9._-]+$')
      and instructor_signature_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.staff_briefings validate constraint staff_briefings_instructor_signature_path_shape;

-- staff_briefing_participants.signature_path — signatures: <орг>/briefing/<ведомость>/<имя> или .../sheet/<имя>
alter table public.staff_briefing_participants
  drop constraint if exists staff_briefing_participants_signature_path_shape;
alter table public.staff_briefing_participants
  add constraint staff_briefing_participants_signature_path_shape check (
    signature_path is null
    or (
      signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/briefing/' || briefing_id::text || '/(sheet/)?[A-Za-z0-9._-]+$')
      and signature_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.staff_briefing_participants validate constraint staff_briefing_participants_signature_path_shape;

-- fuel_card_handovers.signature_path — signatures: <орг>/cards/<карта>/<имя>
alter table public.fuel_card_handovers
  drop constraint if exists fuel_card_handovers_signature_path_shape;
alter table public.fuel_card_handovers
  add constraint fuel_card_handovers_signature_path_shape check (
    signature_path is null
    or (
      signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/cards/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$')
      and signature_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.fuel_card_handovers validate constraint fuel_card_handovers_signature_path_shape;

-- fuel_card_handovers.company_signature_path — signatures: <орг>/cards/<карта>/<имя>
alter table public.fuel_card_handovers
  drop constraint if exists fuel_card_handovers_company_signature_path_shape;
alter table public.fuel_card_handovers
  add constraint fuel_card_handovers_company_signature_path_shape check (
    company_signature_path is null
    or (
      company_signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/cards/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$')
      and company_signature_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.fuel_card_handovers validate constraint fuel_card_handovers_company_signature_path_shape;

-- inventory_items.photo_path — documents: <орг>/inventory/<вещь>/<имя>
alter table public.inventory_items
  drop constraint if exists inventory_items_photo_path_shape;
alter table public.inventory_items
  add constraint inventory_items_photo_path_shape check (
    photo_path is null
    or (
      photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventory/' || id::text || '/[A-Za-z0-9._-]+$')
      and photo_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.inventory_items validate constraint inventory_items_photo_path_shape;

-- inventory_items.receipt_path — documents: <орг>/inventory/<вещь>/<имя>
alter table public.inventory_items
  drop constraint if exists inventory_items_receipt_path_shape;
alter table public.inventory_items
  add constraint inventory_items_receipt_path_shape check (
    receipt_path is null
    or (
      receipt_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventory/' || id::text || '/[A-Za-z0-9._-]+$')
      and receipt_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.inventory_items validate constraint inventory_items_receipt_path_shape;

-- inventory_count_signatures.signature_path — signatures: <орг>/inventur/<пересчёт>/<имя>
alter table public.inventory_count_signatures
  drop constraint if exists inventory_count_signatures_signature_path_shape;
alter table public.inventory_count_signatures
  add constraint inventory_count_signatures_signature_path_shape check (
    signature_path is null
    or (
      signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventur/' || count_id::text || '/[A-Za-z0-9._-]+$')
      and signature_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.inventory_count_signatures validate constraint inventory_count_signatures_signature_path_shape;

-- fuel_statements.archive_path — imports: <орг>/fuel-statements/<выписка>.xlsx или .pdf
alter table public.fuel_statements
  drop constraint if exists fuel_statements_archive_path_shape;
alter table public.fuel_statements
  add constraint fuel_statements_archive_path_shape check (
    archive_path is null
    or (
      archive_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/fuel-statements/' || id::text || '\.(xlsx|pdf)$')
      and archive_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.fuel_statements validate constraint fuel_statements_archive_path_shape;

-- company_chat_attachments.storage_path — chat: <компания>/<автор>/<имя>
alter table public.company_chat_attachments
  drop constraint if exists company_chat_attachments_storage_path_shape;
alter table public.company_chat_attachments
  add constraint company_chat_attachments_storage_path_shape check (
    storage_path ~ ('^' || organization_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$')
    and storage_path !~ '/\.\.?$'
  ) not valid;
alter table public.company_chat_attachments validate constraint company_chat_attachments_storage_path_shape;

-- ma_documents.file_path — documents: <компания>/pq/<имя> или <компания>/pq-restricted/<имя>
alter table public.ma_documents
  drop constraint if exists ma_documents_file_path_shape;
alter table public.ma_documents
  add constraint ma_documents_file_path_shape check (
    file_path is null
    or (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(pq|pq-restricted)/[A-Za-z0-9._-]+$')
      and file_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.ma_documents validate constraint ma_documents_file_path_shape;

-- ma_upload_batches.file_path — documents: <компания>/pq-restricted/<имя> (или pq/ у старых)
alter table public.ma_upload_batches
  drop constraint if exists ma_upload_batches_file_path_shape;
alter table public.ma_upload_batches
  add constraint ma_upload_batches_file_path_shape check (
    file_path is null
    or (
      file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(pq|pq-restricted)/[A-Za-z0-9._-]+$')
      and file_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.ma_upload_batches validate constraint ma_upload_batches_file_path_shape;

-- ma_export_snapshots.stored_path — ma-exports: <компания>/<uuid>.pdf
alter table public.ma_export_snapshots
  drop constraint if exists ma_export_snapshots_stored_path_shape;
alter table public.ma_export_snapshots
  add constraint ma_export_snapshots_stored_path_shape check (
    stored_path is null
    or (
      stored_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$')
      and stored_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.ma_export_snapshots validate constraint ma_export_snapshots_stored_path_shape;

-- feedback_messages.photo_paths — documents: <орг>/feedback/<uuid>.jpg
alter table public.feedback_messages
  drop constraint if exists feedback_messages_photo_paths_shape;
alter table public.feedback_messages
  add constraint feedback_messages_photo_paths_shape check (
    cardinality(photo_paths) = 0
    or (
      array_to_string(photo_paths, '|', '<null>') ~ ('^(' || organization_id::text || '/feedback/[A-Za-z0-9._-]+' || ')(\|(' || organization_id::text || '/feedback/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(photo_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.feedback_messages validate constraint feedback_messages_photo_paths_shape;

-- complaints.source_photo_paths — documents: <орг>/complaints/<имя>
alter table public.complaints
  drop constraint if exists complaints_source_photo_paths_shape;
alter table public.complaints
  add constraint complaints_source_photo_paths_shape check (
    cardinality(source_photo_paths) = 0
    or (
      array_to_string(source_photo_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(source_photo_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.complaints validate constraint complaints_source_photo_paths_shape;

-- complaint_comments.file_paths — documents: <орг>/complaints/<имя>
alter table public.complaint_comments
  drop constraint if exists complaint_comments_file_paths_shape;
alter table public.complaint_comments
  add constraint complaint_comments_file_paths_shape check (
    cardinality(file_paths) = 0
    or (
      array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.complaint_comments validate constraint complaint_comments_file_paths_shape;

-- warenschaden_claims.source_file_paths — documents: <орг>/warenschaden/<имя>
alter table public.warenschaden_claims
  drop constraint if exists warenschaden_claims_source_file_paths_shape;
alter table public.warenschaden_claims
  add constraint warenschaden_claims_source_file_paths_shape check (
    cardinality(source_file_paths) = 0
    or (
      array_to_string(source_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(source_file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.warenschaden_claims validate constraint warenschaden_claims_source_file_paths_shape;

-- warenschaden_claims.proof_file_paths — documents: <орг>/warenschaden/<имя>
alter table public.warenschaden_claims
  drop constraint if exists warenschaden_claims_proof_file_paths_shape;
alter table public.warenschaden_claims
  add constraint warenschaden_claims_proof_file_paths_shape check (
    cardinality(proof_file_paths) = 0
    or (
      array_to_string(proof_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(proof_file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.warenschaden_claims validate constraint warenschaden_claims_proof_file_paths_shape;

-- warenschaden_claims.split_file_paths — documents: <орг>/warenschaden/<имя>
alter table public.warenschaden_claims
  drop constraint if exists warenschaden_claims_split_file_paths_shape;
alter table public.warenschaden_claims
  add constraint warenschaden_claims_split_file_paths_shape check (
    cardinality(split_file_paths) = 0
    or (
      array_to_string(split_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(split_file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.warenschaden_claims validate constraint warenschaden_claims_split_file_paths_shape;

-- warenschaden_comments.file_paths — documents: <орг>/warenschaden/<имя>
alter table public.warenschaden_comments
  drop constraint if exists warenschaden_comments_file_paths_shape;
alter table public.warenschaden_comments
  add constraint warenschaden_comments_file_paths_shape check (
    cardinality(file_paths) = 0
    or (
      array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.warenschaden_comments validate constraint warenschaden_comments_file_paths_shape;

-- warenschaden_months.file_paths — documents: <орг>/warenschaden/<имя>
alter table public.warenschaden_months
  drop constraint if exists warenschaden_months_file_paths_shape;
alter table public.warenschaden_months
  add constraint warenschaden_months_file_paths_shape check (
    cardinality(file_paths) = 0
    or (
      array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$')
      and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)'
    )
  ) not valid;
alter table public.warenschaden_months validate constraint warenschaden_months_file_paths_shape;

-- Последним: employees — самая горячая таблица. Исключительная блокировка на время
-- добавления ограничения держится до конца транзакции, поэтому её блок стоит в конце.
-- employees.photo_path — documents: <орг>/employees/<сотрудник>/<имя>
alter table public.employees
  drop constraint if exists employees_photo_path_shape;
alter table public.employees
  add constraint employees_photo_path_shape check (
    photo_path is null
    or (
      photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/employees/' || id::text || '/[A-Za-z0-9._-]+$')
      and photo_path !~ '/\.\.?$'
    )
  ) not valid;
alter table public.employees validate constraint employees_photo_path_shape;

commit;
