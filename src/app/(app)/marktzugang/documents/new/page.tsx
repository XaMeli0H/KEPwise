// src/app/(app)/marktzugang/documents/new/page.tsx — загрузка документа: два
// пути. «Распознать (ИИ)» (этап 3) — пакет PDF или фото, ИИ режет и
// предзаполняет; «Вручную» (этап 2) — тип, даты, страницы. С `?type=&instance=`
// (из пункта трекера) по умолчанию ручной; с `?batch=` — ещё документ из уже
// загруженного файла. Без ИИ (нет доступа, ключа, квоты) — только вручную,
// и сказано почему.
import Link from "next/link";
import { redirect } from "next/navigation";
import { MaRecognizeForm } from "@/components/marktzugang/recognize-form";
import { FocusScreen } from "@/components/ui/focus-screen";
import { MaDocumentForm } from "@/components/marktzugang/document-form";
import { documentFormOptions, maAiAvailability, maPageContext, safeMaBack } from "@/lib/marktzugang/page-context";
import { t } from "@/lib/i18n/messages";

export default async function MaNewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; instance?: string; batch?: string; back?: string; mode?: string }>;
}) {
  const sp = await searchParams;
  const { session, locale, state, canEdit, companyId, isCompanyAdmin } = await maPageContext();
  if (!canEdit) redirect("/marktzugang/documents");
  const options = documentFormOptions(state);
  const back = safeMaBack(sp.back, "/marktzugang/documents");
  // Разрезанный ИИ пакет или пакет в обработке ручной разметке не подлежит.
  const batch = sp.batch
    ? state.batches.find((b) => b.id === sp.batch && b.file_path !== null && b.status === "done" && !b.result?.split) ?? null
    : null;
  const preType = sp.type && options.types.some((x) => x.code === sp.type) ? sp.type : "";
  const ai = batch ? null : await maAiAvailability(session);
  const mode = batch || !ai?.ready ? "manual" : sp.mode === "manual" || (preType && sp.mode !== "ai") ? "manual" : "ai";
  const q = (m: string) => {
    const p = new URLSearchParams();
    if (sp.type) p.set("type", sp.type);
    if (sp.instance) p.set("instance", sp.instance);
    if (sp.back) p.set("back", sp.back);
    p.set("mode", m);
    return `/marktzugang/documents/new?${p.toString()}`;
  };
  const AI_REASON = { no_access: "maAiReasonNoAccess", not_configured: "maAiReasonNotConfigured", limit: "maAiReasonLimit", support: "maAiSupportClosed", off: "aiDisabledByOrg" } as const;

  return (
    <FocusScreen
      title={batch ? t(locale, "maAssignDocument") : t(locale, "maUploadAction")}
      subtitle={preType ? options.types.find((x) => x.code === preType)?.name : null}
    >
      {!batch && ai?.ready && (
        <nav className="flex gap-2" aria-label={t(locale, "maUploadAction")}>
          {(["ai", "manual"] as const).map((m) => (
            // Режим заменяет адрес (01.10): «назад» уводит с формы, а не на прежний режим.
            <Link
              replace
              scroll={false}
              key={m}
              href={q(m)}
              aria-current={mode === m ? "page" : undefined}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                mode === m ? "bg-foreground text-background" : "bg-card text-foreground shadow-sm hover:bg-muted"
              }`}
            >
              {t(locale, m === "ai" ? "maModeAi" : "maModeManual")}
            </Link>
          ))}
        </nav>
      )}
      {!batch && ai && !ai.ready && (
        <p className="rounded-2xl bg-muted p-3 text-xs text-muted-foreground">{t(locale, AI_REASON[ai.reason])}</p>
      )}
      {mode === "ai" ? (
        <MaRecognizeForm companyId={companyId} />
      ) : (
      <MaDocumentForm
        mode={
          batch
            ? {
                kind: "batch",
                batchId: batch.id,
                pages: batch.pages,
                restricted: (batch.file_path ?? "").startsWith(`${companyId}/pq-restricted/`),
                fileName: batch.file_name,
              }
            : { kind: "new" }
        }
        initial={{
          doc_type: preType,
          instance_key: sp.instance ?? "",
          issued_on: "",
          valid_until: "",
          page_from: "",
          page_to: "",
          note: "",
        }}
        {...options}
        companyId={companyId}
        isCompanyAdmin={isCompanyAdmin}
        back={back}
      />
      )}
    </FocusScreen>
  );
}
