import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/safe-next";
import { homePath } from "@/lib/auth/home";
import { isAllScope, locationsOpenHref } from "@/lib/auth/scope";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { resolveDecision, type ResolveResult } from "@/lib/inventory/resolve";
import { openInventoryItemInItsLocation } from "@/lib/actions/inventory-qr";
import { normalizeQrCode } from "@/lib/inventory/qr";

// Страница QR-наклейки: по скану человек попадает на вещь. Бумага живёт годы, а
// права и локации меняются, поэтому решение — по ответу базы каждый раз:
// своя локация → карточка; другая локация фирмы → кнопка «перейти и открыть»;
// фирма вещи, но права нет → одна фраза без данных вещи; иначе → «такой вещи нет»
// (не различаем «нет» и «чужая фирма», чтобы по id нельзя было выведать вещь).
// Без входа сюда не доходят: `proxy.ts` уводит на /login?next=/i/<id>.
//
// В пути — uuid (старые наклейки, работают всегда) или короткий код вещи (235,
// `/I/<КОД>` → `/i/<КОД>`, регистр не важен). Код решает `inventory_resolve_code`,
// и дальше страница работает только с `item_id` из ответа базы: кнопка
// переключения на не-uuid молча уводит в /tools, поэтому код туда не передаём.
//
// Вещь передана в связанную фирму (238): база ведёт по журналу передач к живой
// записи. Может человек её открыть — ответ несёт `item_id` ЖИВОЙ записи, и даже
// у старой uuid-наклейки страница берёт uuid из ответа, а не из пути (иначе открылась
// бы списанная вещь прежней фирмы). Не может — «Вещь передана в фирму “Б”».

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

  let decision = resolveDecision(result, session.organization?.id ?? "", itemId ?? "");
  // Открыть или переключиться можно только с uuid вещи: без него (база не дала
  // item_id) экран тот же, что у «такой вещи нет».
  if ((decision.kind === "open" || decision.kind === "switch") && !itemId) decision = { kind: "not_found" };
  // База сказала «своя локация», а в активной у человека права нет (наблюдатель,
  // платформенный): не открываем карточку, которая всё равно увела бы домой.
  if (decision.kind === "open" && !hasModuleAccess(session, "inventory")) decision = { kind: "no_right" };
  // «Все локации» (08.10): вещь в активной локации, но карточка `/inventory/<id>`
  // в общем режиме закрыта proxy — входим в локацию вещи через `/locations/open`
  // (снимает метку и ставит её локацию). Обычный режим — прямо в карточку.
  if (decision.kind === "open") {
    redirect(isAllScope(session) && session.organization ? locationsOpenHref(session.organization.id, decision.href) : decision.href);
  }
  // Вещь передана, и живая запись — в ДРУГОЙ фирме человека (238): говорим «фирма “Б”»,
  // а не «локация». Локация своей фирмы — прежние слова.
  const otherCompany =
    decision.kind === "switch" && decision.companyName && !session.depots.some((d) => d.id === decision.orgId)
      ? decision.companyName
      : null;

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4 px-4 py-10">
      {decision.kind === "switch" && itemId ? (
        <>
          <p className="text-base text-foreground">
            {otherCompany
              ? tFormat(locale, "lnkQrOtherCompany", { name: otherCompany })
              : tFormat(locale, "invQrOtherLocation", { label: decision.label })}
          </p>
          <form action={openInventoryItemInItsLocation.bind(null, itemId)}>
            <button
              type="submit"
              className="min-h-11 w-full rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white dark:bg-neutral-100 dark:text-neutral-900"
            >
              {otherCompany
                ? tFormat(locale, "lnkQrSwitchCompany", { name: otherCompany })
                : tFormat(locale, "invQrSwitch", { label: decision.label })}
            </button>
          </form>
        </>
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
