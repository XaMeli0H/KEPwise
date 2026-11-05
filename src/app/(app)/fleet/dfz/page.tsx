// «Digitaler Fahrzeugschein» по всей фирме (спек 2026-11-05-ikfz-dfz §6.4): три группы —
// «Нет цифрового», «QR-код ждёт сканирования», «В i-Kfz-App» — с массовыми действиями,
// чтобы 40 машин не заводить 80 кликами по карточкам, и кнопкой «Телефон держателя
// сменился» в шапке.
//
// Право — как у /fleet/handovers: видит каждый с «Автопарком» хотя бы на просмотр, действия —
// с «Автопарк: изменять». Область — головная фирма плюс локации; в режиме «Все локации»
// сначала просят выбрать локацию (тот же редирект). Действия пишут в активную организацию,
// поэтому машины других локаций в списке видны, но без галочки — с подсказкой переключиться.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { isPickScope, pickHref } from "@/lib/auth/scope";
import { depotLabel } from "@/lib/auth/active-org";
import { createClient } from "@/lib/supabase/server";
import { listOrgDfz } from "@/lib/dfz/read-server";
import { fleetEditOrgIds } from "@/lib/dfz/edit-scope";
import { qrDeadline, qrPhase, QR_DAYS } from "@/lib/dfz/qr";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { pluralWord } from "@/lib/i18n/plural";
import { DfzList, type DfzListItem } from "@/components/fleet/dfz-list";

const BASE = "/fleet/dfz";

function daysBetween(from: string, to: string): number {
  const d = (iso: string) => {
    const [y, m, day] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, day) / 86_400_000;
  };
  return d(to) - d(from);
}

export default async function FleetDfzPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet")) redirect(homePath(session));
  if (isPickScope(session)) redirect(pickHref(BASE));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);
  const orgIds = [...new Set([orgId, ...session.depots.map((d) => d.id)])];
  const canEdit = canEditModule(session, "fleet");

  const supabase = await createClient();
  const rows = await listOrgDfz(supabase, orgIds);
  const depotName = new Map(session.depots.map((d) => [d.id, depotLabel(d, t(locale, "depotHead"))]));
  const manyOrgs = new Set(rows.map((r) => r.organizationId)).size > 1;
  const d = (iso: string | null) => formatDate(iso, null, locale);

  const items: DfzListItem[] = rows.map((r) => {
    const base = {
      vehicleId: r.vehicleId,
      plate: r.plate,
      // Название локации — только когда в списке их несколько.
      location: manyOrgs ? (depotName.get(r.organizationId) ?? null) : null,
      selectable: canEdit && r.organizationId === orgId,
    };
    if (r.state === "qr_issued") {
      const issued = r.qrIssuedOn ?? today;
      const phase = qrPhase(issued, today);
      const left = Math.max(0, QR_DAYS - daysBetween(issued, today));
      return {
        ...base,
        group: "qr" as const,
        line:
          phase === "expired"
            ? t(locale, "dfzQrExpired")
            : tFormat(locale, "dfzListQrLeft", {
                days: String(left),
                dayWord: pluralWord(t(locale, "dfzDayForms"), left, locale),
                date: d(qrDeadline(issued)),
              }),
        warn: phase !== "ok",
      };
    }
    if (r.state === "active") {
      const driver = r.assignedEmployee;
      // «Без приложения» — не копия: в счёт копий не входит, но предупреждения о водителе не даёт.
      const driverHasCopy = driver ? r.copies.some((c) => c.employeeId === driver.id) : true;
      const copiesCount = r.copies.filter((c) => c.status !== "waived").length;
      return {
        ...base,
        group: "active" as const,
        line: [tFormat(locale, "dfzActiveSince", { date: d(r.activatedOn) }).replace(/\.$/, ""), tFormat(locale, "dfzListCopies", { count: String(copiesCount) })].join(" · "),
        // «Закреплённый без копии» — та же строка, что в блоке карточки.
        warnLine: !driverHasCopy && driver ? tFormat(locale, "dfzAssignedNoCopy", { name: driver.name || "—" }) : null,
        warn: !driverHasCopy,
      };
    }
    // none и invalid: обоим нужен QR-код (из invalid «Уже в приложении» сервер не пустит).
    return {
      ...base,
      group: "none" as const,
      line: r.state === "invalid" ? t(locale, "dfzListInvalid") : "",
      warn: r.state === "invalid",
    };
  });

  return (
    <div className="space-y-3 lg:mx-auto lg:w-full lg:max-w-3xl">
      <div>
        <h1 className="page-title">{t(locale, "dfzTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "dfzListDesc")}</p>
      </div>
      {items.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">{t(locale, "noVehicles")}</p>
      ) : (
        <DfzList
          items={items}
          canEdit={canEdit}
          otherOrgs={canEdit && rows.some((r) => r.organizationId !== orgId)}
          phoneScopeMany={canEdit && fleetEditOrgIds(session).length > 1}
        />
      )}
    </div>
  );
}
