"use client";
// Материалы инструктажей в платформенном кабинете (миграция 166).
//
// Таблица «тема × язык»: видно, за какую дату лежит бланк и какой он версии,
// и сразу видно дыру — тему без редакции на каком-то языке. Ниже — форма
// загрузки НОВОЙ редакции: она кладёт новый объект и новую строку реестра,
// старая остаётся. Удаления нет намеренно: на прежнюю редакцию ссылаются
// копии, уже вшитые в закрытые ведомости фирм.
//
// Файл уходит не через server action, а на /api/platform/briefing-templates:
// у действий тело ограничено 2 МБ, бланк бывает до 20 МБ.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { LIBRARY_TOPICS, TEMPLATE_LOCALES } from "@/lib/briefings/template-library";
import type { BriefingTemplateListRow } from "@/lib/actions/platform";

/** Ключ строки реестра: тема + вариант + язык. Редакции внутри — по дате. */
function key(category: string, variant: string, locale: string): string {
  return `${category}:${variant}:${locale}`;
}

// Приходит не вся строка реестра: ни пути в бакете, ни автора загрузки — их
// таблица не рисует, а в payload страницы им делать нечего (ревью 20.09).
export function BriefingTemplatesSection({ templates }: { templates: BriefingTemplateListRow[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Свежая редакция каждой клетки. Список приходит уже отсортированным
  // (edition_date desc), поэтому первая встреченная и есть свежая.
  const newest = new Map<string, BriefingTemplateListRow>();
  for (const tpl of templates) {
    const k = key(tpl.category, tpl.variant, tpl.locale);
    if (!newest.has(k)) newest.set(k, tpl);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // Тема и вариант приходят одним полем — так в списке не собрать пару,
    // которой в библиотеке нет.
    const [category, variant = ""] = String(data.get("topic") ?? "").split(":");
    data.set("category", category);
    data.set("variant", variant);
    data.delete("topic");
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const res = await fetch("/api/platform/briefing-templates", { method: "POST", body: data });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || json.error) {
        setError(json.error ?? "error");
        return;
      }
      setDone(true);
      formRef.current?.reset();
      router.refresh();
    } catch {
      setError("error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="file" className="inline size-4 -translate-y-px" /> {t("briefTplSection")}
      </summary>

      <p className="mt-2 text-xs text-muted-foreground">{t("briefTplHint")}</p>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-2 font-medium">{t("briefTplTopic")}</th>
              {TEMPLATE_LOCALES.map((loc) => (
                <th key={loc} className="py-1 pr-2 font-medium tabular-nums">
                  {loc.toUpperCase()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LIBRARY_TOPICS.map((topic) => (
              <tr key={`${topic.category}:${topic.variant}`} className="border-t border-border align-top">
                <td className="py-1.5 pr-2">
                  <span className="font-medium">{t(topic.titleKey)}</span>
                  <span className="block text-[11px] text-muted-foreground">{topic.lawNote}</span>
                </td>
                {TEMPLATE_LOCALES.map((loc) => {
                  const tpl = newest.get(key(topic.category, topic.variant, loc));
                  return (
                    <td key={loc} className="py-1.5 pr-2 tabular-nums">
                      {tpl ? (
                        <>
                          <span className="block">{formatDate(tpl.edition_date, null, locale)}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            {t("briefTplVersion")} {tpl.version_label}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">{t("briefTplNone")}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form ref={formRef} onSubmit={submit} className="mt-3 space-y-2 border-t border-border pt-3">
        <p className="text-xs font-medium">{t("briefTplUploadNew")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            name="topic"
            required
            defaultValue=""
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-xs"
          >
            <option value="" disabled>
              —
            </option>
            {LIBRARY_TOPICS.map((topic) => (
              <option key={`${topic.category}:${topic.variant}`} value={`${topic.category}:${topic.variant}`}>
                {t(topic.titleKey)}
              </option>
            ))}
          </select>
          <select
            name="locale"
            required
            defaultValue="de"
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-xs"
          >
            {TEMPLATE_LOCALES.map((loc) => (
              <option key={loc} value={loc}>
                {loc.toUpperCase()}
              </option>
            ))}
          </select>
          <input
            type="date"
            name="edition_date"
            required
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-xs"
          />
          <input
            type="text"
            name="version_label"
            required
            maxLength={20}
            placeholder={t("briefTplVersion")}
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-xs"
          />
        </div>
        <input
          type="file"
          name="file"
          required
          accept="application/pdf"
          className="block w-full text-xs"
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={busy}
            className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
          >
            {busy ? "…" : t("briefTplUploadNew")}
          </button>
          {done && <span className="text-xs text-emerald-600">{t("briefTplSaved")}</span>}
          {error && <span className="text-xs text-red-600">{t(error)}</span>}
        </div>
      </form>
    </details>
  );
}
