// src/app/(app)/pqkep/data/page.tsx — PQ-KEP: данные по годам (численность, обороты, Nachunternehmer).
import Link from "next/link";
import { redirect } from "next/navigation";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getPqYearData } from "@/lib/pqkep/query";
import {
  addPqSubcontractor,
  archivePqSubcontractor,
  saveHeadcountOverrides,
  savePqRevenue,
  savePqSubcontractorRevenue,
} from "@/lib/actions/pqkep";
import type { EmploymentType } from "@/types/database";

// "unknown" не строка анкеты — она отдельно всплывает как maUnknownWarning
// (владельцу нужно доразметить сотрудников), поэтому сюда не входит.
const CATEGORIES: { key: EmploymentType; label: string }[] = [
  { key: "full_time", label: "maFullTime" },
  { key: "part_time", label: "maPartTime" },
  { key: "temporary", label: "maTemporary" },
  { key: "lent_out", label: "maLentOut" },
  { key: "mini_job", label: "maMiniJob" },
  { key: "borrowed", label: "maBorrowed" },
  { key: "managing_director", label: "maManagingDir" },
];

const euro = (cents: number | null) => (cents === null ? "" : String(Math.round(cents / 100)));
// Нечисловой мусор (крафтовый запрос в обход type="number") = null, а не NaN:
// NaN сериализовался бы в null уже в Postgres и маскировал бы ошибку ввода.
const toCents = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const toCountOrNull = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
};

async function addSub(formData: FormData) {
  "use server";
  await addPqSubcontractor({
    name: String(formData.get("name") ?? ""),
    address: String(formData.get("address") ?? ""),
  });
}

export default async function PqDataPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит данные, но не редактирует (сервер всё равно проверит).
  const canEdit = isAdmin(session) || canEditModule(session, "compliance");
  const data = await getPqYearData(session.organization.id);
  const currentYear = data.years[2];
  const today = new Date().toISOString().slice(0, 10);

  const cellInput = "w-16 rounded-lg border border-border bg-background px-1.5 py-1 text-right text-sm";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maDataTitle")}</h1>
        <Link href="/pqkep" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>

      {data.unknownCount > 0 && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          {tFormat(locale, "maUnknownWarning", { count: data.unknownCount })}
        </p>
      )}

      {/* min-w-0: сбрасывает дефолтный min-inline-size fieldset'а, иначе ломается mobile. */}
      <fieldset disabled={!canEdit} className="min-w-0 space-y-4">
      {/* Матрица численности: своя форма на каждый год (переопределения — годы до KEPwise). */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div>
          <p className="text-sm font-medium">{t(locale, "maHeadcountTitle")}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "maOverrideHint")}</p>
        </div>
        {data.years.map((year) => {
          async function saveYear(formData: FormData) {
            "use server";
            await saveHeadcountOverrides({
              year,
              rows: CATEGORIES.map(({ key }) => ({
                category: key,
                total_count: toCountOrNull(formData.get(`${key}_total`)),
                kep_count: toCountOrNull(formData.get(`${key}_kep`)),
              })),
            });
          }
          return (
            <form
              key={year}
              action={saveYear}
              className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th className="py-1 text-left font-medium">{year}</th>
                      <th className="px-1 text-right font-medium">{t(locale, "maGesamtCol")}</th>
                      <th className="px-1 text-right font-medium">{t(locale, "maKepCol")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CATEGORIES.map(({ key, label }) => {
                      const override = data.overrides[year].find((o) => o.category === key);
                      const computed = data.computed[year][key];
                      return (
                        <tr key={key} className="border-t border-border">
                          <td className="py-1.5 pr-2">{t(locale, label)}</td>
                          <td className="px-1 text-right">
                            <input
                              name={`${key}_total`}
                              type="number"
                              min={0}
                              inputMode="numeric"
                              className={cellInput}
                              defaultValue={override?.total_count ?? ""}
                              placeholder={String(computed.total)}
                            />
                          </td>
                          <td className="px-1 text-right">
                            <input
                              name={`${key}_kep`}
                              type="number"
                              min={0}
                              inputMode="numeric"
                              className={cellInput}
                              defaultValue={override?.kep_count ?? ""}
                              placeholder={String(computed.kep)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {canEdit && (
                <SubmitButton variant="secondary">
                  {t(locale, "save")} · {year}
                </SubmitButton>
              )}
            </form>
          );
        })}
      </section>

      {/* Обороты нетто по годам; для текущего года through_date фиксирует «по какое число». */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "maRevenueTitle")}</p>
        {data.years.map((year) => {
          const r = data.revenues[year];
          async function saveRevenue(formData: FormData) {
            "use server";
            await savePqRevenue({
              year,
              total_cents: toCents(formData.get("total")),
              kep_cents: toCents(formData.get("kep")),
              through_date: year === currentYear ? today : null,
            });
          }
          return (
            <form
              key={year}
              action={saveRevenue}
              className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0"
            >
              <p className="text-sm font-medium">{year}</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor={`rev-total-${year}`}>{t(locale, "maRevenueTotal")}</Label>
                  <Input
                    id={`rev-total-${year}`}
                    name="total"
                    type="number"
                    min={0}
                    inputMode="decimal"
                    defaultValue={euro(r?.total_cents ?? null)}
                  />
                </div>
                <div>
                  <Label htmlFor={`rev-kep-${year}`}>{t(locale, "maRevenueKep")}</Label>
                  <Input
                    id={`rev-kep-${year}`}
                    name="kep"
                    type="number"
                    min={0}
                    inputMode="decimal"
                    defaultValue={euro(r?.kep_cents ?? null)}
                  />
                </div>
              </div>
              {canEdit && <SubmitButton variant="secondary">{t(locale, "save")}</SubmitButton>}
            </form>
          );
        })}
      </section>

      {/* Nachunternehmer: только N-1/N — вопрос анкеты про Nachunternehmereinsatz
          спрашивает про текущий и предшествующий год, N-2 не нужен. */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "maSubcontractorsTitle")}</p>
        {data.subcontractors.length === 0 && (
          <p className="text-sm text-muted-foreground">{t(locale, "maNoSubcontractors")}</p>
        )}
        <div className="space-y-3">
          {data.subcontractors.map((s) => {
            async function archiveSub() {
              "use server";
              await archivePqSubcontractor({ id: s.id });
            }
            return (
              <div key={s.id} className="rounded-xl border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{s.name}</p>
                    {s.address && <p className="truncate text-xs text-muted-foreground">{s.address}</p>}
                  </div>
                  {canEdit && (
                    <form action={archiveSub} className="shrink-0">
                      <button type="submit" className="text-xs text-muted-foreground hover:underline">
                        {t(locale, "maArchive")}
                      </button>
                    </form>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {[data.years[1], data.years[2]].map((year) => {
                    async function saveSubRevenue(formData: FormData) {
                      "use server";
                      await savePqSubcontractorRevenue({
                        subcontractor_id: s.id,
                        year,
                        amount_cents: toCents(formData.get("amount")),
                      });
                    }
                    return (
                      <form key={year} action={saveSubRevenue} className="space-y-1">
                        <Label htmlFor={`sub-${s.id}-${year}`}>{tFormat(locale, "maSubRevenueYear", { year })}</Label>
                        <div className="flex gap-1.5">
                          <Input
                            id={`sub-${s.id}-${year}`}
                            name="amount"
                            type="number"
                            min={0}
                            inputMode="decimal"
                            defaultValue={euro(s.revenues[year])}
                          />
                          {canEdit && <SubmitButton variant="secondary">✓</SubmitButton>}
                        </div>
                      </form>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        {canEdit && (
          <form action={addSub} className="grid grid-cols-2 gap-2 border-t border-border pt-3">
            <div>
              <Label htmlFor="sub_name">{t(locale, "maSubName")}</Label>
              <Input id="sub_name" name="name" required />
            </div>
            <div>
              <Label htmlFor="sub_address">{t(locale, "maSubAddress")}</Label>
              <Input id="sub_address" name="address" />
            </div>
            <SubmitButton variant="secondary" className="col-span-2">
              {t(locale, "maAddSubcontractor")}
            </SubmitButton>
          </form>
        )}
      </section>
      </fieldset>
    </div>
  );
}
