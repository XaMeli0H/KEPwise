// src/app/(app)/marktzugang/documents/new/page.tsx — загрузка документа вручную
// (этап 2, без ИИ): файл, тип, даты, страницы. С `?type=&instance=` — из пункта
// трекера; с `?batch=` — ещё документ из уже загруженного файла.
import { redirect } from "next/navigation";
import { FocusScreen } from "@/components/ui/focus-screen";
import { MaDocumentForm } from "@/components/marktzugang/document-form";
import { documentFormOptions, maPageContext, safeMaBack } from "@/lib/marktzugang/page-context";
import { t } from "@/lib/i18n/messages";

export default async function MaNewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; instance?: string; batch?: string; back?: string }>;
}) {
  const sp = await searchParams;
  const { locale, state, canEdit, companyId, isCompanyAdmin } = await maPageContext();
  if (!canEdit) redirect("/marktzugang/documents");
  const options = documentFormOptions(state);
  const back = safeMaBack(sp.back, "/marktzugang/documents");
  const batch = sp.batch ? state.batches.find((b) => b.id === sp.batch) ?? null : null;
  const preType = sp.type && options.types.some((x) => x.code === sp.type) ? sp.type : "";

  return (
    <FocusScreen
      title={batch ? t(locale, "maAssignDocument") : t(locale, "maUploadAction")}
      subtitle={preType ? options.types.find((x) => x.code === preType)?.name : null}
    >
      <MaDocumentForm
        mode={
          batch
            ? {
                kind: "batch",
                batchId: batch.id,
                pages: batch.pages,
                restricted: batch.file_path.startsWith(`${companyId}/pq-restricted/`),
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
    </FocusScreen>
  );
}
