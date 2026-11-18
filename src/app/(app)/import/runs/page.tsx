// src/app/(app)/import/runs/page.tsx — что загружали и можно ли это вернуть.
//
// Экран отвечает на два вопроса разом: «покажи, что мы тебе присылали» (спор с
// клиентом о содержимом файла) и «верни как было» (импорт записал не то).
// Первое живёт 90 дней, второе — 30; сроки на экране названы, чтобы человек не
// узнавал о них в момент, когда файл уже удалён.
import { readAll } from "@/lib/supabase/paged";
import { homePath } from "@/lib/auth/home";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { importArchiveView } from "@/lib/import/access-state";
import { rollbackBlock } from "@/lib/import/rollback";
import { ImportRunsList, type RunView } from "@/components/import/import-runs";
import type { ImportRun } from "@/types/database";

export default async function ImportRunsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "fuel") ||
    hasModuleAccess(session, "hr") ||
    hasModuleAccess(session, "inventory") ||
    // Лист «Bußgelder»: загрузившему штрафы нужен архив и откат своей загрузки.
    hasModuleAccess(session, "incidents");
  if (!canAccess) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  // Направления, на которые у человека нет права, отсекает RLS — здесь нарочно
  // нет второго фильтра по листу: иначе правило пришлось бы держать в согласии
  // в двух местах.
  // Без потолка: файл обещан на 90 дней, а с `.limit(50)` 51-я загрузка
  // выпадала из списка, пока её исходник ещё лежал в бакете — дотянуться до
  // него было нечем. Читаем страницами; горизонт и так ограничен чисткой.
  const orgId = session.organization.id;
  // Пустой список и «ты не видишь загрузки» — разные вещи (17.11.2026): RLS пускает по
  // праву ПРАВКИ листа, а страница — по просмотру. Без права ни на один лист базу не
  // спрашиваем и пустоту не выдаём за «ничего не грузили».
  const view = importArchiveView(session);
  const { data } = view === "none" ? { data: [] } : await readAll((from, to) =>
    supabase
      .from("import_runs")
      .select("*")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .range(from, to),
  );

  const runs = (data ?? []) as ImportRun[];
  const names = await authorNames(supabase, runs.map((r) => r.uploaded_by));
  const now = new Date();

  const views: RunView[] = runs.map((run) => ({
    id: run.id,
    sheet: run.sheet,
    fileName: run.file_name,
    uploadedBy: run.uploaded_by ? (names.get(run.uploaded_by) ?? "") : "",
    createdAt: run.created_at,
    expiresAt: run.expires_at,
    fileAvailable: Boolean(run.file_path) && !run.file_deleted_at,
    created: run.created_count,
    updated: run.updated_count,
    skipped: run.skipped_count,
    errors: run.error_count,
    rolledBackAt: run.rolled_back_at,
    // Срок считаем на сервере: у телефона, забытого открытым с вечера, дата
    // своя, и кнопка отката жила бы на день дольше положенного.
    block: rollbackBlock(run, now),
  }));

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="page-title">{t(locale, "importRunsTitle")}</h1>
        <Link href="/import" className="text-sm text-muted-foreground underline">
          {t(locale, "importNav")}
        </Link>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "importRunsDesc")}</p>
      {view === "none" ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">{t(locale, "importRunsNoRights")}</p>
      ) : (
        <>
          <ImportRunsList runs={views} />
          {view === "partial" && (
            <p className="mt-3 text-xs text-muted-foreground">{t(locale, "importRunsPartialNote")}</p>
          )}
        </>
      )}
    </div>
  );
}
