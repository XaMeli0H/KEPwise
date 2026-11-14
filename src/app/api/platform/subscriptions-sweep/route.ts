// Vercel Cron (ежедневно 03:00 UTC): продвигает подписки по датам
// (trialing/active с истёкшей датой → read_only). Защита: CRON_SECRET.
// Сюда же прицеплены ночной синк телематики, чистка исходников импорта и выписок
// топлива по сроку хранения и уборка выгрузок досье старше суток: на Vercel Hobby всего
// 2 крон-слота и оба заняты. У каждого прицепа свой catch — их падение не
// должно трогать биллинг.
//
// Порядок (ночной аудит 27.09, M3): сначала биллинг и кадровые прицепы, затем
// запись прогона в «Здоровье», и только ПОСЛЕДНЕЙ — телематика с бюджетом
// времени. Раньше она шла первой без таймаутов: зависший провайдер доводил роут
// до maxDuration, и Vercel убивал его раньше, чем подписки, увольнения и
// сама запись прогона успевали выполниться.
import { sweepSubscriptions } from "@/lib/billing/sweep-server";
import { runTelematicsSweep } from "@/lib/telematics/sync-server";
import { TELEMATICS_SWEEP_BUDGET_MS, deadlineAt } from "@/lib/telematics/budget";
import { sweepFuelStatementFiles, sweepImportFiles, sweepImportSnapshots } from "@/lib/import/retention-server";
import { sweepActivity } from "@/lib/activity/sweep";
import { sweepVehicleDays } from "@/lib/billing/vehicle-days-server";
import { recordCronRun, updateCronRun } from "@/lib/activity/track-server";
import { NIGHTLY_CRON_JOB, cronTrailersOk } from "@/lib/activity/cron-health";
import { sweepReportExports } from "@/lib/reports/export-storage-server";
import { sweepDueDismissals } from "@/lib/personnel/dismissal-sweep-server";
import { sweepOrphanSickNotes } from "@/lib/personnel/sick-notes-sweep-server";
import { sweepTransferOrphans } from "@/lib/linked/orphans-sweep-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sweepChat } from "@/lib/chat/retention-server";
import { sweepWorktime } from "@/lib/worktime/retention-server";

export const maxDuration = 300;

type Failed = { error: string };

/** Прицеп со своим catch: его падение не роняет остальные и видно в «Здоровье». */
async function guarded<T>(name: string, run: () => Promise<T>): Promise<T | Failed> {
  try {
    return await run();
  } catch (e) {
    console.error(`[platform/subscriptions-sweep] ${name} failed:`, e);
    return { error: "failed" };
  }
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const startedAt = Date.now();

  // Замер парка компаний (142/213) — до перевода подписок: строка описывает
  // вчерашний день, и подписка, которую проход ниже переведёт в «только чтение»,
  // вчера ещё была активной — день идёт в счёт.
  const vehicleDays = await guarded("vehicle days", () => sweepVehicleDays());
  // Биллинг — первым после замера: ради него крон и существует.
  const subscriptions = await guarded("subscriptions", () => sweepSubscriptions());
  // Назначенные увольнения: у кого последний рабочий день позади — в архив, и только
  // тогда освобождаются машина, тур и карта (161). Кадровый прицеп сообщает о сбое
  // СЧЁТЧИКОМ (`failed`, `notReleased`) — его учитывает cronTrailersOk.
  const dismissals = await guarded("dismissals", () => sweepDueDismissals());
  // Сканы Krankenschein без строки старше суток (182): данные о здоровье без
  // цели хранения; удалить их из приложения больше некому.
  const sickNotes = await guarded("sick notes sweep", () => sweepOrphanSickNotes());
  const imports = await guarded("import retention", () => sweepImportFiles());
  // Содержимое снимков строк старше срока отката (вопрос 77): «как было» с адресом и
  // кадровыми номерами нужно только откату и после него не хранится. Отметки «строку
  // создал импорт» остаются.
  const importSnapshots = await guarded("import snapshots retention", () => sweepImportSnapshots());
  // Исходники выписок топлива старше 90 дней (151): файл убирается, выписка и заправки остаются.
  const fuelStatements = await guarded("fuel statement retention", () => sweepFuelStatementFiles());
  // Статистика активности: события 90 дней, присутствие 30 (спек 13.09).
  const activity = await guarded("activity retention", () => sweepActivity());
  // Выгрузки досье старше суток (150): при выгрузке убирается только своя организация,
  // а у той, что перестала выгружать, файлы лежали бы бессрочно. Наилучшее усилие.
  const reportExports = await guarded("report exports", () => sweepReportExports(createAdminClient()));
  // Чат фирмы (202): сообщения старше срока компании (12 месяцев) с файлами,
  // объекты бакета без строки старше суток.
  const chat = await guarded("chat retention", () => sweepChat());
  // Учёт рабочего времени старше срока хранения (2 года, § 7.5): дни, месяцы и журнал
  // удаляет функция базы, аудит пишет она же. Сбой — счётчиком `errors`.
  const worktime = await guarded("worktime retention", () => sweepWorktime());
  // Копии файлов передачи в связанную фирму без строки старше суток: передача
  // оборвалась между копией и записью базы (orphans-sweep-server.ts). Последним из
  // прицепов: обход хранилища может быть долгим и не должен отнимать время у
  // остальных; телематика, как и прежде, идёт после записи прогона.
  const transferOrphans = await guarded("transfer orphans sweep", () => sweepTransferOrphans());

  const done = { subscriptions, dismissals, sickNotes, imports, importSnapshots, fuelStatements, activity, vehicleDays, reportExports, chat, worktime, transferOrphans };
  // «Здоровье» на экране «Нагрузка» краснеет и когда упал прицеп — любым из трёх
  // способов (ключ `error`, массив `errors`, счётчик сбоев): иначе учёт стоит
  // месяцами при зелёном прогоне (случай 065 из AGENTS.md).
  const beforeTelematicsOk = cronTrailersOk(done);
  // Запись прогона — ДО телематики: её гибель по maxDuration больше не стирает
  // след подписок и увольнений. Телематика дописывает итог в ту же строку.
  // `job` — метка ночного задания (196): «Нагрузка» судит о ночном кроне только по ней,
  // а сбои минутного крона карты показывает своей строкой.
  const runId = await recordCronRun(beforeTelematicsOk, Date.now() - startedAt, {
    job: NIGHTLY_CRON_JOB,
    ...done,
    telematics: { pending: true },
  });

  // Телематика — последней и с бюджетом от старта роута: перед каждой фирмой и
  // машиной проверяется срок, у каждого запроса к провайдеру свой таймаут.
  const telematics = await guarded("telematics", () =>
    runTelematicsSweep({ deadline: deadlineAt(startedAt + TELEMATICS_SWEEP_BUDGET_MS) }),
  );
  const ok = cronTrailersOk({ ...done, telematics });
  await updateCronRun(runId, ok, Date.now() - startedAt, { job: NIGHTLY_CRON_JOB, ...done, telematics });

  const body = { ok, ...done, telematics };
  return "error" in subscriptions ? Response.json(body, { status: 500 }) : Response.json(body);
}
