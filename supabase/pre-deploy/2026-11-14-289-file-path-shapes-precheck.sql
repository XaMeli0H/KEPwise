-- Запрос-проверка к миграции 289 (форма пути файла). Только чтение: ничего не пишет и не меняет.
-- Запускать в SQL Editor на проде ДО применения 289. Один запрос, одна таблица результата.
--   table_column      — таблица.колонка;
--   total_rows        — всего строк в таблице;
--   bad_rows          — строк, которые не пройдут будущее ограничение (NULL проходит, как в CHECK);
--   example_bad_shape — до трёх примеров формы плохого пути, ГДЕ каждый uuid заменён на <uuid>,
--                       посторонние сегменты на <seg>, последний сегмент на <file>: ни имён
--                       файлов, ни идентификаторов, ни слов из чужих путей в ответ не попадает.
-- Чистая база: bad_rows = 0 в каждой строке. Любое другое число — 289 пока не применять.
with
  tot as (
    select 'employee_documents.file_path' as tc, count(*) as n from public.employee_documents
    union all
    select 'employee_ausweis_notices.file_path' as tc, count(*) as n from public.employee_ausweis_notices
    union all
    select 'employees.photo_path' as tc, count(*) as n from public.employees
    union all
    select 'sick_leaves.certificate_path' as tc, count(*) as n from public.sick_leaves
    union all
    select 'vehicle_documents.file_path' as tc, count(*) as n from public.vehicle_documents
    union all
    select 'insurance_files.file_path' as tc, count(*) as n from public.insurance_files
    union all
    select 'fine_files.file_path' as tc, count(*) as n from public.fine_files
    union all
    select 'accidents.report_path' as tc, count(*) as n from public.accidents
    union all
    select 'accident_signatures.signature_path' as tc, count(*) as n from public.accident_signatures
    union all
    select 'vehicle_damage_signatures.signature_path' as tc, count(*) as n from public.vehicle_damage_signatures
    union all
    select 'vehicle_handover_signatures.signature_path' as tc, count(*) as n from public.vehicle_handover_signatures
    union all
    select 'vehicle_handover_photos.photo_path' as tc, count(*) as n from public.vehicle_handover_photos
    union all
    select 'vehicle_damage_marks.photo_url' as tc, count(*) as n from public.vehicle_damage_marks
    union all
    select 'vehicle_damage_report_hashes.snapshot_path' as tc, count(*) as n from public.vehicle_damage_report_hashes
    union all
    select 'staff_briefings.material_path' as tc, count(*) as n from public.staff_briefings
    union all
    select 'staff_briefings.instructor_signature_path' as tc, count(*) as n from public.staff_briefings
    union all
    select 'staff_briefing_participants.signature_path' as tc, count(*) as n from public.staff_briefing_participants
    union all
    select 'fuel_card_handovers.signature_path' as tc, count(*) as n from public.fuel_card_handovers
    union all
    select 'fuel_card_handovers.company_signature_path' as tc, count(*) as n from public.fuel_card_handovers
    union all
    select 'inventory_items.photo_path' as tc, count(*) as n from public.inventory_items
    union all
    select 'inventory_items.receipt_path' as tc, count(*) as n from public.inventory_items
    union all
    select 'inventory_count_signatures.signature_path' as tc, count(*) as n from public.inventory_count_signatures
    union all
    select 'fuel_statements.archive_path' as tc, count(*) as n from public.fuel_statements
    union all
    select 'company_chat_attachments.storage_path' as tc, count(*) as n from public.company_chat_attachments
    union all
    select 'ma_documents.file_path' as tc, count(*) as n from public.ma_documents
    union all
    select 'ma_upload_batches.file_path' as tc, count(*) as n from public.ma_upload_batches
    union all
    select 'ma_export_snapshots.stored_path' as tc, count(*) as n from public.ma_export_snapshots
    union all
    select 'feedback_messages.photo_paths' as tc, count(*) as n from public.feedback_messages
    union all
    select 'complaints.source_photo_paths' as tc, count(*) as n from public.complaints
    union all
    select 'complaint_comments.file_paths' as tc, count(*) as n from public.complaint_comments
    union all
    select 'warenschaden_claims.source_file_paths' as tc, count(*) as n from public.warenschaden_claims
    union all
    select 'warenschaden_claims.proof_file_paths' as tc, count(*) as n from public.warenschaden_claims
    union all
    select 'warenschaden_claims.split_file_paths' as tc, count(*) as n from public.warenschaden_claims
    union all
    select 'warenschaden_comments.file_paths' as tc, count(*) as n from public.warenschaden_comments
    union all
    select 'warenschaden_months.file_paths' as tc, count(*) as n from public.warenschaden_months
  ),
  bad as (
    select 'employee_documents.file_path' as tc, file_path::text as v from public.employee_documents where not (file_path is null or ( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/employee-docs/' || employee_id::text || '/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$' ))
    union all
    select 'employee_ausweis_notices.file_path' as tc, file_path::text as v from public.employee_ausweis_notices where not (file_path is null or ( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/pq-notices/' || employee_id::text || '/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$' ))
    union all
    select 'employees.photo_path' as tc, photo_path::text as v from public.employees where not (photo_path is null or ( photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/employees/' || id::text || '/[A-Za-z0-9._-]+$') and photo_path !~ '/\.\.?$' ))
    union all
    select 'sick_leaves.certificate_path' as tc, certificate_path::text as v from public.sick_leaves where not (certificate_path is null or ( certificate_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/sick-notes/' || employee_id::text || '/[A-Za-z0-9._-]+$') and certificate_path !~ '/\.\.?$' ))
    union all
    select 'vehicle_documents.file_path' as tc, file_path::text as v from public.vehicle_documents where not (file_path is null or ( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || vehicle_id::text || '/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$' ))
    union all
    select 'insurance_files.file_path' as tc, file_path::text as v from public.insurance_files where not (( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/insurance/' || policy_id::text || '/[A-Za-z0-9._-]+$') or file_path ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$' ) and file_path !~ '/\.\.?$')
    union all
    select 'fine_files.file_path' as tc, file_path::text as v from public.fine_files where not (file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/incidents/fines/' || fine_id::text || '/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$')
    union all
    select 'accidents.report_path' as tc, report_path::text as v from public.accidents where not (report_path is null or ( report_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/incidents/accidents/' || id::text || '/[A-Za-z0-9._-]+$') and report_path !~ '/\.\.?$' ))
    union all
    select 'accident_signatures.signature_path' as tc, signature_path::text as v from public.accident_signatures where not (signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/accidents/' || accident_id::text || '/[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$')
    union all
    select 'vehicle_damage_signatures.signature_path' as tc, signature_path::text as v from public.vehicle_damage_signatures where not (signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || inspection_id::text || '/[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$')
    union all
    select 'vehicle_handover_signatures.signature_path' as tc, signature_path::text as v from public.vehicle_handover_signatures where not (signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(handover/)?' || handover_id::text || '/[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$')
    union all
    select 'vehicle_handover_photos.photo_path' as tc, photo_path::text as v from public.vehicle_handover_photos where not (photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/damage-marks/[A-Za-z0-9._-]+$') and photo_path !~ '/\.\.?$')
    union all
    select 'vehicle_damage_marks.photo_url' as tc, photo_url::text as v from public.vehicle_damage_marks where not (photo_url is null or ( photo_url ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/damage-marks/[A-Za-z0-9._-]+$') and photo_url !~ '/\.\.?$' ))
    union all
    select 'vehicle_damage_report_hashes.snapshot_path' as tc, snapshot_path::text as v from public.vehicle_damage_report_hashes where not (snapshot_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' || coalesce(inspection_id, repair_id)::text || '\.html$') and snapshot_path !~ '/\.\.?$')
    union all
    select 'staff_briefings.material_path' as tc, material_path::text as v from public.staff_briefings where not (material_path is null or ( material_path ~ ('^' || organization_id::text || '/briefings/[A-Za-z0-9._-]+$') and material_path !~ '/\.\.?$' ))
    union all
    select 'staff_briefings.instructor_signature_path' as tc, instructor_signature_path::text as v from public.staff_briefings where not (instructor_signature_path is null or ( instructor_signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/briefing/' || id::text || '/[A-Za-z0-9._-]+$') and instructor_signature_path !~ '/\.\.?$' ))
    union all
    select 'staff_briefing_participants.signature_path' as tc, signature_path::text as v from public.staff_briefing_participants where not (signature_path is null or ( signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/briefing/' || briefing_id::text || '/(sheet/)?[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$' ))
    union all
    select 'fuel_card_handovers.signature_path' as tc, signature_path::text as v from public.fuel_card_handovers where not (signature_path is null or ( signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/cards/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$' ))
    union all
    select 'fuel_card_handovers.company_signature_path' as tc, company_signature_path::text as v from public.fuel_card_handovers where not (company_signature_path is null or ( company_signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/cards/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$') and company_signature_path !~ '/\.\.?$' ))
    union all
    select 'inventory_items.photo_path' as tc, photo_path::text as v from public.inventory_items where not (photo_path is null or ( photo_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventory/' || id::text || '/[A-Za-z0-9._-]+$') and photo_path !~ '/\.\.?$' ))
    union all
    select 'inventory_items.receipt_path' as tc, receipt_path::text as v from public.inventory_items where not (receipt_path is null or ( receipt_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventory/' || id::text || '/[A-Za-z0-9._-]+$') and receipt_path !~ '/\.\.?$' ))
    union all
    select 'inventory_count_signatures.signature_path' as tc, signature_path::text as v from public.inventory_count_signatures where not (signature_path is null or ( signature_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/inventur/' || count_id::text || '/[A-Za-z0-9._-]+$') and signature_path !~ '/\.\.?$' ))
    union all
    select 'fuel_statements.archive_path' as tc, archive_path::text as v from public.fuel_statements where not (archive_path is null or ( archive_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/fuel-statements/' || id::text || '\.(xlsx|pdf)$') and archive_path !~ '/\.\.?$' ))
    union all
    select 'company_chat_attachments.storage_path' as tc, storage_path::text as v from public.company_chat_attachments where not (storage_path ~ ('^' || organization_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$') and storage_path !~ '/\.\.?$')
    union all
    select 'ma_documents.file_path' as tc, file_path::text as v from public.ma_documents where not (file_path is null or ( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(pq|pq-restricted)/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$' ))
    union all
    select 'ma_upload_batches.file_path' as tc, file_path::text as v from public.ma_upload_batches where not (file_path is null or ( file_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(pq|pq-restricted)/[A-Za-z0-9._-]+$') and file_path !~ '/\.\.?$' ))
    union all
    select 'ma_export_snapshots.stored_path' as tc, stored_path::text as v from public.ma_export_snapshots where not (stored_path is null or ( stored_path ~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$') and stored_path !~ '/\.\.?$' ))
    union all
    select 'feedback_messages.photo_paths' as tc, coalesce((select e from unnest(photo_paths) as e where e is null or e !~ ('^' || organization_id::text || '/feedback/[A-Za-z0-9._-]+' || '$') limit 1), photo_paths[1]) as v from public.feedback_messages where not (cardinality(photo_paths) = 0 or ( array_to_string(photo_paths, '|', '<null>') ~ ('^(' || organization_id::text || '/feedback/[A-Za-z0-9._-]+' || ')(\|(' || organization_id::text || '/feedback/[A-Za-z0-9._-]+' || '))*$') and array_to_string(photo_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'complaints.source_photo_paths' as tc, coalesce((select e from unnest(source_photo_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '$') limit 1), source_photo_paths[1]) as v from public.complaints where not (cardinality(source_photo_paths) = 0 or ( array_to_string(source_photo_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '))*$') and array_to_string(source_photo_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'complaint_comments.file_paths' as tc, coalesce((select e from unnest(file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '$') limit 1), file_paths[1]) as v from public.complaint_comments where not (cardinality(file_paths) = 0 or ( array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/complaints/[A-Za-z0-9._-]+' || '))*$') and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'warenschaden_claims.source_file_paths' as tc, coalesce((select e from unnest(source_file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '$') limit 1), source_file_paths[1]) as v from public.warenschaden_claims where not (cardinality(source_file_paths) = 0 or ( array_to_string(source_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$') and array_to_string(source_file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'warenschaden_claims.proof_file_paths' as tc, coalesce((select e from unnest(proof_file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '$') limit 1), proof_file_paths[1]) as v from public.warenschaden_claims where not (cardinality(proof_file_paths) = 0 or ( array_to_string(proof_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$') and array_to_string(proof_file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'warenschaden_claims.split_file_paths' as tc, coalesce((select e from unnest(split_file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '$') limit 1), split_file_paths[1]) as v from public.warenschaden_claims where not (cardinality(split_file_paths) = 0 or ( array_to_string(split_file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$') and array_to_string(split_file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'warenschaden_comments.file_paths' as tc, coalesce((select e from unnest(file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '$') limit 1), file_paths[1]) as v from public.warenschaden_comments where not (cardinality(file_paths) = 0 or ( array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$') and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
    union all
    select 'warenschaden_months.file_paths' as tc, coalesce((select e from unnest(file_paths) as e where e is null or e !~ ('^' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '$') limit 1), file_paths[1]) as v from public.warenschaden_months where not (cardinality(file_paths) = 0 or ( array_to_string(file_paths, '|', '<null>') ~ ('^(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || ')(\|(' || '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/warenschaden/[A-Za-z0-9._-]+' || '))*$') and array_to_string(file_paths, '|', '<null>') !~ '/\.\.?(\||$)' ))
  ),
  masked as (
    select b.tc,
           coalesce(
             (select string_agg(
                       case
                         when t.ord = c.cnt then '<file>'
                         when t.s ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then '<uuid>'
                         when t.s = any (array['employee-docs', 'pq-notices', 'employees', 'sick-notes', 'insurance', 'incidents', 'fines', 'accidents', 'handover', 'damage-marks', 'briefings', 'briefing', 'sheet', 'cards', 'inventory', 'inventur', 'fuel-statements', 'pq', 'pq-restricted', 'feedback', 'complaints', 'warenschaden']) then t.s
                         else '<seg>'
                       end,
                       '/' order by t.ord)
                from unnest(string_to_array(b.v, '/')) with ordinality as t(s, ord)
                cross join lateral (select cardinality(string_to_array(b.v, '/')) as cnt) as c),
             case when b.v is null then '<null>' else '<empty>' end
           ) as shape
      from bad b
  )
select t.tc as table_column,
       t.n as total_rows,
       count(m.tc) as bad_rows,
       (array_to_string((array_agg(distinct m.shape))[1:3], '  ;  ')) as example_bad_shape
  from tot t
  left join masked m on m.tc = t.tc
 group by t.tc, t.n
 order by (count(m.tc) = 0), t.tc;

-- Необязательно, отдельным запросом: сколько строк полисов держат прежнюю форму пути
-- <орг>/<машина>/<имя> (перенесены из документов машины в 100 и 102). Ограничение их
-- пропускает; число нужно, чтобы решить, переложить ли их позже в папку полиса.
-- select count(*) as legacy_insurance_files from public.insurance_files
--  where file_path !~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/insurance/');
