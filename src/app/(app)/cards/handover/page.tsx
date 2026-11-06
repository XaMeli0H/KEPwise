// Передача топливной карты отдельным экраном: /cards/handover?mode=issue|return|replace
// (&card=<id> — с карточки карты). Списки фильтруются здесь, по режиму, как у
// передачи авто (fleet/handover/page.tsx): человек не может выбрать карту, с
// которой действие невозможно, а действие проверяет ещё раз.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { FocusScreen } from "@/components/ui/focus-screen";
import {
  CardHandoverWizard,
  type CardHandoverMode,
  type HandoverCardOption,
} from "@/components/cards/card-handover-wizard";
import type { FuelCard } from "@/types/database";
import { dateIn } from "@/lib/i18n/datetime";
import { handoverDateFloor } from "@/lib/cards/corrections";
import { canEditAnyCards, cardWriteOrgIds, cardsCompanyWide } from "@/lib/cards/scope-server";
import { depotLabel } from "@/lib/auth/active-org";

export default async function CardHandoverPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; card?: string }>;
}) {
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Право на запись по модулю «Топливо»; просмотрщик по прямому адресу — домой,
  // не пятисотка (правило из парка).
  // Вся фирма (05.11): вход — с правом «изменять» хотя бы в одной локации вида.
  if (!canEditModule(session, "fuel") && !canEditAnyCards(session)) redirect(homePath(session));
  const mode: CardHandoverMode = sp.mode === "return" ? "return" : sp.mode === "replace" ? "replace" : "issue";
  const supabase = await createClient();
  const locale = resolveLocale(session.profile?.locale);
  // Карты и люди всех локаций, где человек может менять карты; одна локация — как раньше.
  const orgIds = cardWriteOrgIds(session);
  const companyWide = cardsCompanyWide(session) && orgIds.length > 1;
  const headLabel = t(locale, "depotHead");
  const placeName = new Map(session.depots.map((d) => [d.id, depotLabel(d, headLabel)]));
  const placeOf = (id: string) => (companyWide ? (placeName.get(id) ?? null) : null);

  const [{ data: cards }, { data: employees }, lastHandovers, moves] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("id, organization_id, provider, card_number, status, current_holder_id")
      .in("organization_id", orgIds)
      .order("card_number"),
    supabase
      .from("employees")
      .select("id, organization_id, full_name")
      .in("organization_id", orgIds)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      .is("archived_at", null)
      .order("full_name"),
    // Последняя запись журнала каждой карты — нижняя граница даты в мастере (ночной
    // аудит 27.09): передача задним числом раньше неё навсегда путала держателя в
    // append-only журнале. Сервер откажет и сам; здесь — чтобы не дать выбрать.
    readAll<{ card_id: string; occurred_on: string }>((from, to) =>
      supabase
        .from("fuel_card_handovers")
        .select("card_id, occurred_on")
        .in("organization_id", orgIds)
        .is("voided_at", null)
        .order("occurred_on", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Переносы карт СЮДА (198, QA 28.09 T2): передачу в новой локации не датируют днём до
    // переноса — тем же правилом откажет триггер базы (`fuel_card_move_day`).
    readAll<{ card_id: string; created_at: string; to_org_id: string }>((from, to) =>
      supabase
        .from("fuel_card_moves")
        .select("card_id, created_at, to_org_id")
        .in("organization_id", orgIds)
        .in("to_org_id", orgIds)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ]);
  if (lastHandovers.error) console.error("[cards] handover wizard last dates:", lastHandovers.error.message);
  if (moves.error) console.error("[cards] handover wizard move dates:", moves.error.message);
  const movedOn = new Map<string, string>();
  // Перенос В ЛОКАЦИЮ КАРТЫ — граница даты её передач (198); переносы в другие — нет.
  const cardOrg = new Map(((cards ?? []) as { id: string; organization_id: string }[]).map((c) => [c.id, c.organization_id]));
  for (const m of moves.data) {
    if (movedOn.has(m.card_id) || cardOrg.get(m.card_id) !== m.to_org_id) continue;
    movedOn.set(m.card_id, dateIn(m.created_at, session.organization.timezone));
  }
  const lastOn = new Map<string, string>();
  for (const h of lastHandovers.data) if (!lastOn.has(h.card_id)) lastOn.set(h.card_id, h.occurred_on);
  const all = (cards ?? []) as Pick<FuelCard, "id" | "organization_id" | "provider" | "card_number" | "status" | "current_holder_id">[];
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  const label = (c: (typeof all)[number]) =>
    `${c.provider} ···· ${c.card_number.replace(/\s+/g, "").slice(-4)}${
      c.current_holder_id ? ` · ${names.get(c.current_holder_id) ?? ""}` : ""
    }${placeOf(c.organization_id) ? ` · ${placeOf(c.organization_id)}` : ""}`;
  const option = (c: (typeof all)[number]): HandoverCardOption => ({
    id: c.id,
    label: label(c),
    holderId: c.current_holder_id,
    lastHandoverOn: handoverDateFloor(lastOn.get(c.id), movedOn.get(c.id)),
    orgId: c.organization_id,
    place: placeOf(c.organization_id),
  });

  // Выдача: только активные и свободные. Возврат и замена: только на руках
  // (заблокированную карту водитель тоже возвращает). Замена получает
  // свободную активную.
  const free = all.filter((c) => c.status === "active" && !c.current_holder_id).map(option);
  const held = all.filter((c) => c.current_holder_id).map(option);
  const listed = mode === "issue" ? free : held;
  const preselected = sp.card && listed.some((c) => c.id === sp.card) ? sp.card : null;

  const title = mode === "issue" ? t(locale, "fcIssueCard") : mode === "return" ? t(locale, "fcReturnCard") : t(locale, "fcReplaceCard");

  return (
    <FocusScreen title={title}>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <CardHandoverWizard
          mode={mode}
          cards={listed}
          freeCards={free}
          drivers={(employees ?? []).map((e) => ({
            id: e.id as string,
            full_name: e.full_name as string,
            orgId: e.organization_id as string,
            place: placeOf(e.organization_id as string),
          }))}
          preselectedCardId={preselected}
          noCardsAtAll={all.length === 0}
          performerName={session.profile?.full_name || ""}
        />
      </div>
    </FocusScreen>
  );
}
