"use client";

// «Профиль → Чат: скрытое» (спек § 8): люди, которых человек скрыл у себя, и
// сообщения, спрятанные его жалобой. «Показать снова» возвращает их в ленту.
import { useEffect, useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDateTime } from "@/lib/i18n/datetime";
import { listChatModeration, unhideReportedMessage, unmuteChatUser } from "@/lib/actions/chat-moderation";

type Data = Awaited<ReturnType<typeof listChatModeration>>;

export function ChatModerationSection({ timezone }: { timezone: string }) {
  const { t, tError, locale } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    listChatModeration()
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (!alive) return;
        const code = errorCode(e);
        setError(code ? tError(code) : t("error"));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function restore(run: () => Promise<unknown>, apply: (d: Data) => Data) {
    setError(null);
    startTransition(async () => {
      try {
        await run();
        setData((d) => (d ? apply(d) : d));
      } catch (e) {
        const code = errorCode(e);
        // Строки уже нет (вернули в другой вкладке, человек стёрт) — цель
        // достигнута: убрать из списка без ошибки.
        if (code === "errRecordGone") {
          setData((d) => (d ? apply(d) : d));
          return;
        }
        setError(code ? tError(code) : t("error"));
      }
    });
  }

  if (!data) {
    return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
  }
  const empty = data.muted.length === 0 && data.hidden.length === 0;
  const again = (onClick: () => void) => (
    <button type="button" disabled={pending} onClick={onClick} className="shrink-0 rounded-lg border px-3 py-1.5 text-sm hover:bg-accent disabled:opacity-50">
      {t("chatShowAgain")}
    </button>
  );

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {empty && <p className="text-sm text-muted-foreground">{t("chatModerationEmpty")}</p>}
      {data.muted.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t("chatModerationMuted")}</p>
          <ul className="divide-y">
            {data.muted.map((m) => (
              <li key={m.userId} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{m.name || t("chatFormerMember")}</span>
                {again(() =>
                  restore(() => unmuteChatUser(m.userId), (d) => ({ ...d, muted: d.muted.filter((x) => x.userId !== m.userId) })),
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.hidden.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t("chatModerationHidden")}</p>
          <ul className="divide-y">
            {data.hidden.map((h) => (
              <li key={h.messageId} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">
                    {h.authorName || t("chatFormerMember")} · {formatDateTime(h.createdAt, timezone, locale)}
                  </span>
                  {h.excerpt && <span className="block break-words">{h.excerpt}</span>}
                </span>
                {again(() =>
                  restore(() => unhideReportedMessage(h.messageId), (d) => ({ ...d, hidden: d.hidden.filter((x) => x.messageId !== h.messageId) })),
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
