import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/safe-next";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { resolveDecision, type ResolveResult } from "@/lib/inventory/resolve";
import { openInventoryItemInItsLocation } from "@/lib/actions/inventory-qr";

// Страница QR-наклейки: по скану человек попадает на вещь. Бумага живёт годы, а
// права и локации меняются, поэтому решение — по ответу базы каждый раз:
// своя локация → карточка; другая локация фирмы → кнопка «перейти и открыть»;
// фирма вещи, но права нет → одна фраза без данных вещи; иначе → «такой вещи нет»
// (не различаем «нет» и «чужая фирма», чтобы по id нельзя было выведать вещь).
// Без входа сюда не доходят: `proxy.ts` уводит на /login?next=/i/<id>.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryStickerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session) redirect(`/login?next=${encodeURIComponent(safeNextPath(`/i/${id}`))}`);
  const locale = resolveLocale(session.profile?.locale);

  let result: ResolveResult | null = null;
  if (UUID.test(id) && session.organization) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("inventory_resolve_item", { p_item: id });
    result = (data ?? null) as ResolveResult | null;
  }

  let decision = resolveDecision(result, session.organization?.id ?? "", id);
  // База сказала «своя локация», а в активной у человека права нет (наблюдатель,
  // платформенный): не открываем карточку, которая всё равно увела бы домой.
  if (decision.kind === "open" && !hasModuleAccess(session,"inventory")) decision = { kind: "no_right" };
  if (decision.kind === "open") redirect(decision.href);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4 px-4 py-10">
      {decision.kind === "switch" ? (
        <>
          <p className="text-base text-neutral-900 dark:text-neutral-100">
            {tFormat(locale, "invQrOtherLocation", { label: decision.label })}
          </p>
          <form action={openInventoryItemInItsLocation.bind(null, id)}>
            <button
              type="submit"
              className="min-h-11 w-full rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white dark:bg-neutral-100 dark:text-neutral-900"
            >
              {tFormat(locale, "invQrSwitch", { label: decision.label })}
            </button>
          </form>
        </>
      ) : (
        <p className="text-base text-neutral-900 dark:text-neutral-100">
          {t(locale, decision.kind === "no_right" ? "invQrNoRight" : "invQrNotFound")}
        </p>
      )}
      <Link
        href={homePath(session)}
        prefetch={false}
        className="text-sm text-neutral-600 underline underline-offset-2 dark:text-neutral-400"
      >
        {t(locale, "invQrHome")}
      </Link>
    </main>
  );
}
