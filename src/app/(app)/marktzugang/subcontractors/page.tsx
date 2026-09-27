// src/app/(app)/marktzugang/subcontractors/page.tsx — Marktzugang: Nachunternehmer.
// PostG verlangt, dass die Zuverlässigkeit von Subunternehmern geprüft wird (§ 6
// Abs. 3 i.V.m. Abs. 2). Zahlen zu Personal/Umsatz gehören NICHT hierher — Umsatz
// ist keine PostG-Pflichtangabe mehr (siehe readiness.ts), Personal-Kategorien
// werden direkt in "Mitarbeiter" gepflegt (/employees).
import { MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getMaHeadcount, getMaSubcontractors } from "@/lib/marktzugang/query";
import { addMaSubcontractor, archiveMaSubcontractor } from "@/lib/actions/marktzugang";

async function addSub(formData: FormData) {
  "use server";
  await addMaSubcontractor({
    name: String(formData.get("name") ?? ""),
    address: String(formData.get("address") ?? ""),
  });
}

export default async function MaSubcontractorsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит данные, но не редактирует (сервер всё равно проверит).
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки. С обходом
  // кнопки оставались активными в режиме только чтения, а отказ гарда говорил
  // администратору «обратись к администратору».
  const canEdit = canEditModule(session, "compliance");
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);

  const [subcontractors, headcount] = await Promise.all([
    getMaSubcontractors(orgId),
    getMaHeadcount(orgId, today),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maSubcontractorsTitle")}</h1>
        <Link href="/marktzugang" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>
      <MaReadOnlyNotice session={session} locale={locale} />

      {headcount.unknownCount > 0 && (
        <Link
          href="/employees"
          className="block rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning hover:underline"
        >
          {tFormat(locale, "maUnknownWarning", { count: headcount.unknownCount })}
        </Link>
      )}

      {/* min-w-0: сбрасывает дефолтный min-inline-size fieldset'а, иначе ломается mobile. */}
      <fieldset disabled={!canEdit} className="min-w-0 space-y-4">
        <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "maSubcontractorsTitle")}</p>
          {subcontractors.length === 0 && (
            <p className="text-sm text-muted-foreground">{t(locale, "maNoSubcontractors")}</p>
          )}
          <div className="space-y-3">
            {subcontractors.map((s) => {
              async function archiveSub() {
                "use server";
                await archiveMaSubcontractor({ id: s.id });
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
