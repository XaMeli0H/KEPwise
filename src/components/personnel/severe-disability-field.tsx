"use client";

// Schwerbehindert ja / nein / nicht angegeben (215) — данные ст. 9 DSGVO.
// Отдельный контрол со своим действием, не поле общей формы карточки: ту правит
// и автопарк. Страница рендерит его только кадровику с правом записи; с правом
// чтения — просто значение, провайдеру — «für Anbieter gesperrt».

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setSevereDisability } from "@/lib/actions/employee-health";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

type Tri = "" | "yes" | "no";
const toTri = (v: boolean | null): Tri => (v === true ? "yes" : v === false ? "no" : "");
const fromTri = (v: Tri): boolean | null => (v === "yes" ? true : v === "no" ? false : null);

export function SevereDisabilityField({ employeeId, value }: { employeeId: string; value: boolean | null }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [current, setCurrent] = useState<Tri>(toTri(value));
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function save(next: Tri) {
    const prev = current;
    setCurrent(next);
    setError(null);
    start(async () => {
      try {
        await setSevereDisability(employeeId, fromTri(next));
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
        router.refresh();
      } catch (e) {
        setCurrent(prev);
        setError(tError(errorCode(e) ?? undefined));
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        id="severe_disability"
        aria-label={t("severeDisability")}
        value={current}
        disabled={pending}
        onChange={(ev) => save(ev.target.value as Tri)}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-60"
      >
        <option value="">{t("notSpecified")}</option>
        <option value="yes">{t("yes")}</option>
        <option value="no">{t("no")}</option>
      </select>
      {saved && <span className="text-sm text-success">✓</span>}
      {error && <p className="w-full text-sm text-danger">{error}</p>}
    </div>
  );
}
