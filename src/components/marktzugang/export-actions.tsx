"use client";

// Кнопки выгрузки Marktzugang (этап 5) и формы экрана экспорта: оборот,
// численность прошлых лет вручную, «подано». Файл собирает сервер
// (`/api/marktzugang/export`), здесь — запрос и скачивание по ссылке.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { markMaExportSubmitted, revokeMaExportSubmission, saveMaHeadcountManual, saveMaTurnover } from "@/lib/actions/marktzugang";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { downloadSigned, gestureStart } from "@/lib/download/client";

export function MaExportButton({
  kind,
  list,
  docId,
  label,
  variant = "secondary",
  after,
}: {
  kind: "bnetza_checklist" | "pq_ausfuellhilfe" | "pq_package" | "client_package" | "file";
  list?: string;
  docId?: string;
  label: string;
  variant?: "primary" | "secondary" | "ghost";
  /** Подсказка после скачивания («подписанную форму загрузи в реестр»). */
  after?: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant={variant}
        loading={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          const started = gestureStart();
          try {
            const res = await fetch("/api/marktzugang/export", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kind, list, docId }),
            });
            const json = (await res.json().catch(() => ({}))) as { url?: string; fileName?: string; error?: string };
            if (!res.ok || !json.url) {
              setError(tError(json.error ?? "error"));
              return;
            }
            // Не переход по ссылке-вложению: на iPhone с экрана «Домой» он запирает
            // в просмотрщике без «назад» (02.10).
            // Сбой скачивания показывает плашка; подсказку «что дальше» рядом с
            // ошибкой не ставим (/qa 02.10).
            if (!(await downloadSigned(json.url, json.fileName, started))) return;
            setDone(true);
            router.refresh();
          } catch {
            setError(t("error"));
          } finally {
            setPending(false);
          }
        }}
      >
        {label}
      </Button>
      {error && <p className="text-xs text-danger">{error}</p>}
      {done && after && <p className="text-xs text-muted-foreground">{after}</p>}
    </div>
  );
}

export function MaTurnoverForm({
  years,
  values,
}: {
  years: [number, number, number];
  values: Record<number, { total: string; kep: string; through: string }>;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [v, setV] = useState(values);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const set = (y: number, k: "total" | "kep" | "through", val: string) =>
    setV((p) => ({ ...p, [y]: { ...(p[y] ?? { total: "", kep: "", through: "" }), [k]: val } }));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSaved(false);
        start(async () => {
          try {
            for (const y of years) {
              const row = v[y] ?? { total: "", kep: "", through: "" };
              await saveMaTurnover({ year: y, total: row.total, kep: row.kep, through: row.through || null });
            }
            setSaved(true);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      {years.map((y, i) => (
        <div key={y} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div>
            <Label htmlFor={`to-total-${y}`}>{i === 2 ? `${t("maExportTurnoverSince")} ${y}` : String(y)}</Label>
            <Input id={`to-total-${y}`} inputMode="decimal" value={v[y]?.total ?? ""} onChange={(e) => set(y, "total", e.target.value)} placeholder="€" />
          </div>
          <div>
            <Label htmlFor={`to-kep-${y}`}>{t("maExportTurnoverKep")}</Label>
            <Input id={`to-kep-${y}`} inputMode="decimal" value={v[y]?.kep ?? ""} onChange={(e) => set(y, "kep", e.target.value)} placeholder="€" />
          </div>
          <div>
            {/* «по дату» — и у прошлого года: неполный год печатается «nur bis …». */}
            <Label htmlFor={`to-through-${y}`}>{t("maExportTurnoverThrough")}</Label>
            <Input id={`to-through-${y}`} type="date" value={v[y]?.through ?? ""} onChange={(e) => set(y, "through", e.target.value)} />
          </div>
        </div>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved && !error && <p className="text-xs text-success">✓</p>}
      <Button type="submit" variant="secondary" loading={pending}>
        {t("save")}
      </Button>
    </form>
  );
}

export function MaHeadcountManualForm({
  year,
  categories,
  values,
}: {
  year: number;
  categories: { key: string; label: string }[];
  values: Record<string, { total: string; kep: string }>;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [v, setV] = useState(values);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSaved(false);
        start(async () => {
          try {
            await saveMaHeadcountManual({
              year,
              rows: categories.map((c) => ({ category: c.key, total: v[c.key]?.total ?? "", kep: v[c.key]?.kep ?? "" })),
            });
            setSaved(true);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      <p className="text-sm font-medium">{year}</p>
      {categories.map((c) => (
        <div key={c.key} className="grid grid-cols-[1fr_5rem_5rem] items-end gap-2">
          <span className="text-xs">{c.label}</span>
          <Input
            aria-label={`${c.label} — ${t("maExportTotal")}`}
            inputMode="decimal"
            value={v[c.key]?.total ?? ""}
            onChange={(e) => setV((p) => ({ ...p, [c.key]: { ...(p[c.key] ?? { total: "", kep: "" }), total: e.target.value } }))}
            placeholder={t("maExportTotal")}
          />
          <Input
            aria-label={`${c.label} — KEP`}
            inputMode="decimal"
            value={v[c.key]?.kep ?? ""}
            onChange={(e) => setV((p) => ({ ...p, [c.key]: { ...(p[c.key] ?? { total: "", kep: "" }), kep: e.target.value } }))}
            placeholder="KEP"
          />
        </div>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved && !error && <p className="text-xs text-success">✓</p>}
      <Button type="submit" variant="secondary" loading={pending}>
        {t("save")}
      </Button>
    </form>
  );
}

export function MaMarkSubmitted({ snapshotId, recipient }: { snapshotId: string; recipient: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [today] = useState(() => localToday());
  const [date, setDate] = useState(today);
  const [to, setTo] = useState(recipient);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => setOpen(true)}>
        {t("maExportMarkSubmitted")}
      </button>
    );
  }
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          try {
            await markMaExportSubmitted({ snapshotId, submittedOn: date, recipient: to, note });
            setOpen(false);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      <div>
        <Label htmlFor={`sub-date-${snapshotId}`}>{t("maExportSubmittedOn")}</Label>
        <Input id={`sub-date-${snapshotId}`} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
      </div>
      <div>
        <Label htmlFor={`sub-to-${snapshotId}`}>{t("maExportRecipient")}</Label>
        <Select id={`sub-to-${snapshotId}`} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="BNETZA">BNetzA</option>
          <option value="PQKEP">PQ-KEP</option>
          <option value="AUFTRAGGEBER">Auftraggeber</option>
          <option value="OTHER">{t("maExportRecipientOther")}</option>
        </Select>
      </div>
      <div className="min-w-0 flex-1">
        <Label htmlFor={`sub-note-${snapshotId}`}>{t("note")}</Label>
        <Input id={`sub-note-${snapshotId}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </div>
      <Button type="submit" variant="secondary" loading={pending}>
        {t("save")}
      </Button>
      {error && <p className="w-full text-xs text-danger">{error}</p>}
    </form>
  );
}

/** Отменить ошибочную отметку «подано» — с причиной; строка остаётся в журнале. */
export function MaRevokeSubmission({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setOpen(true)}>
        {t("maExportRevokeSubmission")}
      </button>
    );
  }
  return (
    <form
      className="mt-1 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          try {
            await revokeMaExportSubmission({ id, reason });
            setOpen(false);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      <div className="min-w-0 flex-1">
        <Label htmlFor={`rev-${id}`}>{t("maExportRevokeReason")}</Label>
        <Input id={`rev-${id}`} value={reason} minLength={3} maxLength={500} onChange={(e) => setReason(e.target.value)} required />
      </div>
      <Button type="submit" variant="secondary" loading={pending}>
        {t("save")}
      </Button>
      {error && <p className="w-full text-xs text-danger">{error}</p>}
    </form>
  );
}

