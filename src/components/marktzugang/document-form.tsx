"use client";

// Форма документа реестра Marktzugang — ручной путь этапа 2 (без ИИ): тип из
// справочника, экземпляр (касса / GF / община), даты, страницы в файле.
// Три режима: новый файл, ещё документ из уже загруженного файла (пакет), правка
// или подтверждение записи. Ручной ввод = подтверждение (Р6).
//
// Файл браузер кладёт сам в папку КОМПАНИИ (`<company>/pq/`, закрытые типы —
// `<company>/pq-restricted/`, П8); сервер сверяет путь, считает хеш и страницы.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DirectFileInput, useDirectFile, useUploadErrorText } from "@/components/ui/direct-upload-form";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { prepareUploadBody, uploadThenSave } from "@/lib/storage/direct-upload";

async function neutralName(file: File) {
  const prepared = await prepareUploadBody(file, "image_or_pdf");
  const ext = /\.[a-z0-9]{1,5}$/i.exec(prepared.objectName)?.[0] ?? "";
  return { ...prepared, objectName: `document${ext.toLowerCase()}` };
}
import { addMaDocument, addMaDocumentFromBatch, updateMaDocument } from "@/lib/actions/marktzugang";

export type FormDocType = {
  code: string;
  name: string;
  instance_kind: "none" | "insurer" | "director" | "gemeinde";
  validity_source: "issue_date" | "explicit_until" | "on_change";
  high: boolean;
  /** Дата выдачи обязательна (у «gültig bis»-типов — если в списках есть лимит возраста). */
  issueRequired: boolean;
};

export type DocFormInitial = {
  doc_type: string;
  instance_key: string;
  issued_on: string;
  valid_until: string;
  page_from: string;
  page_to: string;
  note: string;
};

type Mode =
  | { kind: "new" }
  | { kind: "batch"; batchId: string; pages: number | null; restricted: boolean; fileName: string }
  | {
      kind: "edit";
      docId: string;
      confirm: boolean;
      restricted: boolean;
      pages: number | null;
      /** Файл — свой кусок разрезанного ИИ пакета: страницы не правятся (п. 9). */
      ownFile?: boolean;
    };

export function MaDocumentForm({
  mode,
  initial,
  types,
  insurers,
  directors,
  gemeinden,
  companyId,
  isCompanyAdmin,
  soleProprietor = false,
  back,
}: {
  mode: Mode;
  initial: DocFormInitial;
  types: FormDocType[];
  insurers: { code: string; name: string }[];
  directors: { id: string; name: string }[];
  gemeinden: string[];
  companyId: string;
  isCompanyAdmin: boolean;
  /** Фирма — ИП (Einzelunternehmen, e.K.): Geschäftsführer у неё нет. */
  soleProprietor?: boolean;
  /** Куда вернуться после сохранения. */
  back: string;
}) {
  const { t, tf } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const errorText = useUploadErrorText();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const picker = useDirectFile("image_or_pdf", "ma-doc-file");
  const set = (k: keyof DocFormInitial, value: string) => setV((prev) => ({ ...prev, [k]: value }));

  const type = types.find((x) => x.code === v.doc_type) ?? null;
  // Закрытый тип не смешать с открытым: файл живёт в другой папке (П8).
  // Смена чувствительности у своей записи разрешена (файл переедет, этап 3,
  // прогулка п. 1); у куска общего файла пакета — нет.
  const allowedTypes = useMemo(() => {
    if (mode.kind === "new") return types;
    if (mode.kind === "edit" && mode.ownFile) return types;
    return types.filter((x) => x.high === mode.restricted);
  }, [mode, types]);
  // Свой файл из пакета ИИ не-админ может перевести В закрытые: он первым видит,
  // что Führungszeugnis лёг открытым, и закрыть его — единственное спасение
  // (QA этапа 3). Сервер это разрешает; обратно — только админ.
  const canPickHigh = isCompanyAdmin || (mode.kind === "edit" && mode.ownFile && !mode.restricted);
  const hidesAfterSave = mode.kind === "edit" && !isCompanyAdmin && Boolean(type?.high) && !mode.restricted;
  const insurerOptions = useMemo(
    () => insurers.map((i) => ({ value: i.code, label: i.name, searchText: `${i.name} ${i.code}`.toLowerCase() })),
    [insurers],
  );
  const pagesKnown = mode.kind === "batch" || mode.kind === "edit" ? mode.pages : null;
  const showPages =
    !(mode.kind === "edit" && mode.ownFile) && (mode.kind === "new" || (pagesKnown ?? 0) > 1 || v.page_from !== "");

  function submit() {
    setError(null);
    if (!type) return setError(t("maErrTypeRequired"));
    // Файл выбран, но отклонён (больше 15 МБ, не тот формат) — не сохранять
    // документ молча без него: человек уверен, что файл ушёл.
    if (picker.fileError) return setError(picker.fileError);
    if (type.high && !canPickHigh) return setError(t("maErrRestrictedAdminOnly"));
    const payload = {
      doc_type: v.doc_type,
      instance_key: v.instance_key || null,
      issued_on: v.issued_on || null,
      valid_until: v.valid_until || null,
      page_from: v.page_from || null,
      page_to: v.page_to || null,
      note: v.note,
    };
    start(async () => {
      try {
        if (mode.kind === "edit") {
          await updateMaDocument({ ...payload, id: mode.docId, confirm: mode.confirm });
          // Ставший закрытым документ не-админу больше не открыть — шаг назад и реестр вместо
          // экрана под карточкой. Иначе — та же карточка без ?edit=1, заменой: push клал её в
          // историю второй раз, и первое «Назад» стояло на месте (17.10).
          if (hidesAfterSave) leave.backTo("/marktzugang/documents");
          // «Исправить ↓» открывает ?edit=1 заменой адреса — под формой не карточка, а то, откуда
          // пришли; если всё же карточка (открыли переходом) — шаг назад к ней, без второй копии.
          else leave.returnTo(back, { maxSteps: 1 });
          return;
        } else if (mode.kind === "batch") {
          const res = await addMaDocumentFromBatch({ ...payload, batch_id: mode.batchId });
          // Из пачки — вперёд, в документ: «Назад» вернёт к пачке за следующим.
          router.push(`/marktzugang/documents/${res.id}`);
        } else {
          const file = picker.file();
          const res = await uploadThenSave({
            file,
            folder: `${companyId}/${type.high ? "pq-restricted" : "pq"}/`,
            target: "ma_document",
            // Закрытый документ — под нейтральным именем: исходное имя файла
            // (часто с фамилией) попало бы в путь, видимый всем с просмотром (QA 29.09, S3).
            prepare: type.high ? neutralName : undefined,
            save: (uploaded) =>
              addMaDocument({ ...payload, file_path: uploaded?.path ?? null, file_name: type.high ? null : (uploaded?.name ?? null) }),
          });
          // В файле несколько страниц — карточка вместо формы: там «ещё документ из этого файла».
          // Иначе шаг назад туда, откуда открыли форму. Не push: «Назад» после него снова
          // открывал заполненную форму (17.10).
          if (res.pages && res.pages > 1) leave.to(`/marktzugang/documents/${res.id}`, { refresh: true });
          else leave.back(back, { refresh: true });
          return;
        }
        router.refresh();
      } catch (e) {
        setError(errorText(e));
      }
    });
  }

  return (
    <form
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) submit();
      }}
    >
      {mode.kind === "new" && (
        <DirectFileInput id="ma-doc-file" label={t("maDocFileLabel")} hint={t("maDocFileHint")} picker={picker} />
      )}
      {mode.kind === "batch" && (
        <p className="rounded-xl bg-muted px-3 py-2 text-xs">
          {t("maFromFile")}: <span className="font-medium">{mode.fileName || "PDF"}</span>
          {mode.pages ? ` · ${tf("maPagesCount", { count: mode.pages })}` : ""}
        </p>
      )}

      <div>
        <Label htmlFor="ma-doc-type">{t("maDocType")}</Label>
        <Select
          id="ma-doc-type"
          value={v.doc_type}
          required
          onChange={(e) => setV((prev) => ({ ...prev, doc_type: e.target.value, instance_key: "" }))}
        >
          <option value="">{t("maChooseType")}</option>
          {allowedTypes.map((x) => (
            <option key={x.code} value={x.code} disabled={x.high && !canPickHigh}>
              {x.name}
              {x.high ? ` 🔒${canPickHigh ? "" : ` (${t("maAdminOnlyShort")})`}` : ""}
            </option>
          ))}
        </Select>
        {type?.high && <p className="mt-1 text-[11px] text-muted-foreground">{t("maHighSensitivityHint")}</p>}
        {hidesAfterSave && <p className="mt-1 text-[11px] text-warning">{t("maMoveToRestrictedHint")}</p>}
        {type?.code === "BNETZA_36_OLD" && <p className="mt-1 text-[11px] text-warning">{t("maOld36Hint")}</p>}
      </div>

      {type?.instance_kind === "insurer" && (
        <div>
          <Label>{t("maInstanceInsurer")}</Label>
          <Combobox
            options={insurerOptions}
            value={v.instance_key}
            onChange={(value) => set("instance_key", value)}
            placeholder={t("maInstanceInsurerPlaceholder")}
          />
        </div>
      )}
      {type?.instance_kind === "director" && (
        <div>
          <Label htmlFor="ma-doc-director">{t("maInstanceDirector")}</Label>
          <Select id="ma-doc-director" value={v.instance_key} required onChange={(e) => set("instance_key", e.target.value)}>
            <option value="">—</option>
            {directors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          {/* У ИП справка «на представителя» — ошибка вида (05.10): владельцу выписывают
              справку самой фирмы, а Geschäftsführer, которого просит это поле, у ИП нет. */}
          {soleProprietor && type.code === "STEUER_FA_VERTRETER" ? (
            <div className="mt-1 space-y-1">
              <p className="text-[11px] text-warning">{t("maSoleProprietorTaxHint")}</p>
              {allowedTypes.some((x) => x.code === "STEUER_FA") && (
                <button
                  type="button"
                  className="text-sm font-medium text-accent hover:underline"
                  onClick={() => setV((prev) => ({ ...prev, doc_type: "STEUER_FA", instance_key: "" }))}
                >
                  {t("maSoleProprietorTaxSwitch")}
                </button>
              )}
            </div>
          ) : (
            directors.length === 0 && <p className="mt-1 text-[11px] text-warning">{t("maWhyDirectors")}</p>
          )}
        </div>
      )}
      {type?.instance_kind === "gemeinde" && (
        <div>
          <Label htmlFor="ma-doc-gemeinde">{t("maInstanceGemeinde")}</Label>
          <Input
            id="ma-doc-gemeinde"
            list="ma-gemeinden"
            value={v.instance_key}
            required
            minLength={2}
            maxLength={120}
            onChange={(e) => set("instance_key", e.target.value)}
          />
          <datalist id="ma-gemeinden">
            {gemeinden.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="ma-doc-issued">{t("maDocIssuedOn")}</Label>
          <Input
            id="ma-doc-issued"
            type="date"
            value={v.issued_on}
            required={type?.issueRequired ?? true}
            max={localToday()}
            onChange={(e) => set("issued_on", e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="ma-doc-valid">{t("maDocValidUntilLabel")}</Label>
          <Input
            id="ma-doc-valid"
            type="date"
            value={v.valid_until}
            required={type?.validity_source === "explicit_until"}
            onChange={(e) => set("valid_until", e.target.value)}
          />
        </div>
      </div>
      <p className="-mt-1 text-[11px] text-muted-foreground">
        {type?.validity_source === "explicit_until" ? t("maValidityExplicitHint") : t("maValidityIssueHint")}
      </p>

      {showPages && (
        <div>
          <p className="mb-1 text-sm font-medium">{t("maPagesInFile")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={pagesKnown ?? 500}
              value={v.page_from}
              onChange={(e) => set("page_from", e.target.value)}
              placeholder={t("maPageFrom")}
              aria-label={t("maPageFrom")}
            />
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={pagesKnown ?? 500}
              value={v.page_to}
              onChange={(e) => set("page_to", e.target.value)}
              placeholder={t("maPageTo")}
              aria-label={t("maPageTo")}
            />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("maPagesHint")}</p>
        </div>
      )}

      <div>
        <Label htmlFor="ma-doc-note">{t("note")}</Label>
        <Input id="ma-doc-note" value={v.note} maxLength={500} onChange={(e) => set("note", e.target.value)} />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" loading={pending}>
        {mode.kind === "edit" && mode.confirm ? t("maConfirmAction") : t("save")}
      </Button>
    </form>
  );
}
