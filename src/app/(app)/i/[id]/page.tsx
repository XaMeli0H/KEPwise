import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/safe-next";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { inventoryOrgId } from "@/lib/inventory/org";
import { resolveDecision, type ResolveResult } from "@/lib/inventory/resolve";
import { openRecordInOtherCompany } from "@/lib/actions/linked-records";
import { normalizeQrCode } from "@/lib/inventory/qr";

// Страница QR-наклейки: по скану человек попадает на вещь. Бумага живёт годы, а
// права и локации меняются, поэтому решение — по ответу базы каждый раз.
// Инвентарь общий на фирму (240), локацию ради вещи не переключаем никогда:
// место видно → карточка (из любой локации и из «Все локации»); вещь в локации, где
// человек не состоит → «вещь в локации X, где ты не состоишь», без данных вещи;
// фирма вещи, но права нет → одна фраза без данных вещи; иначе → «такой вещи нет»
// (не различаем «нет» и «чужая фирма», чтобы по id нельзя было выведать вещь).
// Без входа сюда не доходят: `proxy.ts` уводит на /login?next=/i/<id>.
//
// В пути — uuid (старые наклейки, работают всегда) или короткий код вещи (235,
// `/I/<КОД>` → `/i/<КОД>`, регистр не важен). Код решает `inventory_resolve_code`,
// и дальше страница работает только с `item_id` из ответа базы: кнопка
// перехода на не-uuid молча уводит в /tools, поэтому код туда не передаём.
//
// Вещь передана в связанную фирму (238): база ведёт по журналу передач к живой
// записи. Может человек её открыть — ответ несёт `item_id` ЖИВОЙ записи, и даже
// у старой uuid-наклейки страница берёт uuid из ответа, а не из пути (иначе открылась
// бы списанная вещь прежней фирмы); живая запись в другой фирме человека — кнопка
// «перейти в фирму» (`openRecordInOtherCompany`). Не может — «Вещь передана в фирму “Б”».

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryStickerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session) redirect(`/login?next=${encodeURIComponent(safeNextPath(`/i/${id}`))}`);
  const locale = resolveLocale(session.profile?.locale);

  let result: ResolveResult | null = null;
  // uuid вещи — из пути для старых наклеек, из ответа базы для кода. null — открывать нечего.
  let itemId: string | null = null;
  const code = UUID.test(id) ? null : normalizeQrCode(id);
  if (session.organization && (UUID.test(id) || code)) {
    const supabase = await createClient();
    if (code) {
      const { data } = await supabase.rpc("inventory_resolve_code", { p_code: code });
      result = (data ?? null) as ResolveResult | null;
      const fromDb = result && "item_id" in result ? result.item_id : undefined;
      itemId = typeof fromDb === "string" && UUID.test(fromDb) ? fromDb : null;
    } else {
      const { data } = await supabase.rpc("inventory_resolve_item", { p_item: id });
      result = (data ?? null) as ResolveResult | null;
      const live = result && "item_id" in result ? result.item_id : undefined;
      itemId = live === undefined ? id : typeof live === "string" && UUID.test(live) ? live : null;
    }
  }

  let decision = resolveDecision(
    result,
    session.organization ? inventoryOrgId(session as OrgSessionContext) : "",
    itemId ?? "",
  );
  // Открыть или перейти можно только с uuid вещи: без него (база не дала
  // item_id) экран тот же, что у «такой вещи нет».
  if ((decision.kind === "open" || decision.kind === "foreign") && !itemId) decision = { kind: "not_found" };
  // База сказала «своя фирма», а у человека права нет (наблюдатель, платформенный):
  // не открываем карточку, которая всё равно увела бы домой.
  if (decision.kind === "open" && !hasModuleAccess(session, "inventory")) decision = { kind: "no_right" };
  // Карточка вещи открыта и в «Все локации» (инвентарь общий на фирму) — прямо в неё.
  if (decision.kind === "open") redirect(decision.href);
  // Вещь в другой фирме человека: название — из ответа базы (передача 238) или из списка
  // его фирм. Без названия звать «перейти» некуда — экран «такой вещи нет».
  const foreign = decision.kind === "foreign" ? decision : null;
  const otherCompany = foreign
    ? foreign.companyName || session.companies.find((c) => c.id === foreign.orgId)?.name || null
    : null;
  if (decision.kind === "foreign" && !otherCompany) decision = { kind: "not_found" };

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4 px-4 py-10">
      {decision.kind === "foreign" && otherCompany && itemId ? (
        <>
          <p className="text-base text-foreground">{tFormat(locale, "lnkQrOtherCompany", { name: otherCompany })}</p>
          <form action={openRecordInOtherCompany.bind(null, "inventory_item", itemId)}>
            <button
              type="submit"
              className="min-h-11 w-full rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white dark:bg-neutral-100 dark:text-neutral-900"
            >
              {tFormat(locale, "lnkQrSwitchCompany", { name: otherCompany })}
            </button>
          </form>
        </>
      ) : decision.kind === "hidden" ? (
        <p className="text-base text-foreground">
          {decision.label
            ? tFormat(locale, "invQrHiddenLocation", { label: decision.label })
            : t(locale, "invQrHidden")}
        </p>
      ) : decision.kind === "transferred" ? (
        <p className="text-base text-foreground">
          {decision.companyName
            ? tFormat(locale, "lnkQrTransferred", { name: decision.companyName })
            : t(locale, "lnkQrTransferredUnknown")}
        </p>
      ) : (
        <p className="text-base text-foreground">
          {t(locale, decision.kind === "no_right" ? "invQrNoRight" : "invQrNotFound")}
        </p>
      )}
      <Link
        href={homePath(session)}
        prefetch={false}
        className="text-sm text-muted-foreground underline underline-offset-2"
      >
        {t(locale, "invQrHome")}
      </Link>
    </main>
  );
}
