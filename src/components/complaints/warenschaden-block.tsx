// Блок «Warenschaden» в карточке жалобы (спек «Экраны → Карточка жалобы»): ожидается с даты /
// UHB получен (сумма, срок или итог) со ссылкой на требование; у «потеряна» без требования —
// «UHB не заведён» и кнопка «Ожидать UHB». У жалобы в работе без требования блока нет.
// Требование в другом депо (осталось там при переводе водителя) — одно название депо: его
// сумму и итог читает право claims того депо; кнопки «Ожидать UHB» нет — требование есть.
// Если человек состоит в том депо, название — ссылка с переключением локации
// (`/locations/open`, обычный `<a>`: GET с побочным эффектом не префетчим).
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { statusLabel } from "@/lib/warenschaden/labels";
import { locationsOpenHref } from "@/lib/auth/scope";
import type { ComplaintClaim } from "@/lib/warenschaden/query";
import type { ComplaintStatus } from "@/types/database";
import { ExpectButton } from "./expect-button";

export function WarenschadenBlock({
  claim,
  orgId,
  memberOrgIds,
  complaintId,
  complaintStatus,
  canEdit,
  locale,
  timeZone,
}: {
  claim: ComplaintClaim | null;
  /** Организация сессии: требование другой — «в депо X». */
  orgId: string;
  /** Локации, где человек состоит: туда ссылка с переключением. */
  memberOrgIds: readonly string[];
  complaintId: string;
  complaintStatus: ComplaintStatus;
  canEdit: boolean;
  locale: Locale;
  timeZone: string;
}) {
  if (!claim && complaintStatus !== "lost") return null;

  if (claim && claim.organization_id !== orgId) {
    const label = tFormat(locale, "uhbBlockOtherDepot", { depot: claim.depotName || "—" });
    return (
      <section className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "uhbBlockTitle")}</p>
        {memberOrgIds.includes(claim.organization_id) ? (
          <a href={locationsOpenHref(claim.organization_id, `/warenschaden/${claim.id}`)} className="block font-medium underline">
            {label}
          </a>
        ) : (
          <p className="text-muted-foreground">{label}</p>
        )}
      </section>
    );
  }

  let text: string;
  let detail: string | null = null;
  if (!claim) {
    text = t(locale, "uhbBlockNone");
  } else if (claim.status === "expected") {
    text = tFormat(locale, "uhbBlockExpected", { date: formatDate(claim.created_at, timeZone, locale) });
  } else if (!claim.received_on) {
    // «ohne Folgen» без бумаги: UHB так и не пришёл — только итог.
    text = statusLabel(claim.status, locale);
  } else {
    text = tFormat(locale, "uhbBlockReceived", {
      amount: claim.amount_eur === null ? "—" : formatNumber(claim.amount_eur, locale, 2),
      status: statusLabel(claim.status, locale),
    });
    if (claim.status === "open" && claim.search_due_at) {
      detail = tFormat(locale, "uhbSearchDue", { date: formatDate(claim.search_due_at, timeZone, locale) });
    }
  }

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
      <p className="text-sm font-semibold">{t(locale, "uhbBlockTitle")}</p>
      {claim ? (
        <Link prefetch={false} href={`/warenschaden/${claim.id}`} className="block font-medium underline">
          {text}
        </Link>
      ) : (
        <p className="text-muted-foreground">{text}</p>
      )}
      {detail && <p className="text-muted-foreground">{detail}</p>}
      {!claim && canEdit && <ExpectButton complaintId={complaintId} />}
    </section>
  );
}
