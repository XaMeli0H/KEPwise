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
  if (!canEditModule(session, "fuel")) redirect(homePath(session));
  const mode: CardHandoverMode = sp.mode === "return" ? "return" : sp.mode === "replace" ? "replace" : "issue";
  const orgId = session.organization.id;
  const supabase = await createClient();
  const locale = resolveLocale(session.profile?.locale);

  const [{ data: cards }, { data: employees }, lastHandovers, moves] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("id, provider, card_number, status, current_holder_id")
      .eq("organization_id", orgId)
      .order("card_number"),
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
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
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .order("occurred_on", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Переносы карт СЮДА (198, QA 28.09 T2): передачу в новой локации не датируют днём до
    // переноса — тем же правилом откажет триггер базы (`fuel_card_move_day`).
    readAll<{ card_id: string; created_at: string }>((from, to) =>
      supabase
        .from("fuel_card_moves")
        .select("card_id, created_at")
        .eq("organization_id", orgId)
        .eq("to_org_id", orgId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ]);
  if (lastHandovers.error) console.error("[cards] handover wizard last dates:", lastHandovers.error.message);
  if (moves.error) console.error("[cards] handover wizard move dates:", moves.error.message);
  const movedOn = new Map<string, string>();
  for (const m of moves.data) if (!movedOn.has(m.card_id)) movedOn.set(m.card_id, dateIn(m.created_at, session.organization.timezone));
  const lastOn = new Map<string, string>();
  for (const h of lastHandovers.data) if (!lastOn.has(h.card_id)) lastOn.set(h.card_id, h.occurred_on);
  const all = (cards ?? []) as Pick<FuelCard, "id" | "provider" | "card_number" | "status" | "current_holder_id">[];
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  const label = (c: (typeof all)[number]) =>
    `${c.provider} ···· ${c.card_number.replace(/\s+/g, "").slice(-4)}${
      c.current_holder_id ? ` · ${names.get(c.current_holder_id) ?? ""}` : ""
    }`;
  const option = (c: (typeof all)[number]): HandoverCardOption => ({
    id: c.id,
    label: label(c),
    holderId: c.current_holder_id,
    lastHandoverOn: handoverDateFloor(lastOn.get(c.id), movedOn.get(c.id)),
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
          drivers={(employees ?? []).map((e) => ({ id: e.id as string, full_name: e.full_name as string }))}
          preselectedCardId={preselected}
          noCardsAtAll={all.length === 0}
          performerName={session.profile?.full_name || ""}
        />
      </div>
    </FocusScreen>
  );
}
