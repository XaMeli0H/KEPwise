"use client";

// Жалобы на сообщения чата в кабинете платформы (274, спек § 8 «Кабинет»):
// последние 50, неразобранные сверху. Строка — фирма, дата, причина,
// комментарий, снимок текста, вложения, кто пожаловался и автор (с почтами),
// состояние сообщения («В чате» / «уже удалено»). Действия: «Удалить
// сообщение» (подтверждение; только пока сообщение живо), «Разобрано / Вернуть», «Открыть чат фирмы» (только при
// открытом доступе поддержки — тем же входом, что «Войти» в карточке фирмы).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDateTime } from "@/lib/i18n/datetime";
import { REPORT_REASON_KEYS } from "@/lib/chat/moderation";
import { deleteReportedMessage, markChatReportHandled, setActiveOrg } from "@/lib/actions/platform";
import type { ChatReport } from "@/types/database";

/** Снимок длиннее — сворачивается: в ленте жалоб он не должен занимать экран. */
const SNAPSHOT_FOLD = 300;

export type ChatReportRow = ChatReport & { messageAlive: boolean };

export function ChatReportsSection({
  reports,
  orgNames,
  emails,
  supportOpen,
  demoOrgIds,
  timezoneByOrg,
  timezone,
}: {
  reports: ChatReportRow[];
  orgNames: Record<string, string>;
  /** Почта аккаунта по user_id (сервисным ключом на странице). */
  emails: Record<string, string>;
  /** Открыт ли вход в фирму (своя или доступ поддержки включён). */
  supportOpen: Record<string, boolean>;
  /** Демо-фирмы: письмо владельцу о жалобе там не уходит. */
  demoOrgIds: string[];
  /** Часовой пояс фирмы жалобы: время показывается её поясом. */
  timezoneByOrg?: Record<string, string | null | undefined>;
  /** Запасной пояс (кабинета), если у фирмы его нет. */
  timezone: string | null | undefined;
}) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
  const open = reports.filter((r) => !r.handled_at).length;
  const sorted = [...reports].sort((a, b) =>
    !a.handled_at === !b.handled_at ? 0 : a.handled_at ? 1 : -1,
  );
  const demo = new Set(demoOrgIds);

  return (
    <details id="chat-reports" className="rounded-2xl bg-card p-4 shadow-sm" open>
      <summary className="cursor-pointer text-sm font-medium">
        {t("chatReportsInbox")}
        {open > 0 && (
          <span className="ml-2 rounded-full bg-danger/15 px-2 py-0.5 text-xs tabular-nums text-danger">{open}</span>
        )}
      </summary>
      {sorted.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("chatReportsEmpty")}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {sorted.map((r) => (
            <ReportItem
              key={r.id}
              r={r}
              orgName={orgNames[r.organization_id] ?? "—"}
              emails={emails}
              canOpenChat={Boolean(supportOpen[r.organization_id])}
              isDemo={demo.has(r.organization_id)}
              timezone={timezoneByOrg?.[r.organization_id] ?? timezone}
              confirm={confirm}
            />
          ))}
        </ul>
      )}
      {dialog}
    </details>
  );
}

function ReportItem({
  r,
  orgName,
  emails,
  canOpenChat,
  isDemo,
  timezone,
  confirm,
}: {
  r: ChatReportRow;
  orgName: string;
  emails: Record<string, string>;
  canOpenChat: boolean;
  isDemo: boolean;
  timezone: string | null | undefined;
  confirm: (message: string, confirmLabel?: string) => Promise<boolean>;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [expanded, setExpanded] = useState(false);
  const handled = Boolean(r.handled_at);
  const snapshot = r.body_snapshot ?? "";
  const folded = !expanded && snapshot.length > SNAPSHOT_FOLD;

  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        alert(tError(errorCode(e)));
      }
    });

  const person = (name: string | null, id: string | null) => (
    <>
      <span className="text-foreground">{name ?? "—"}</span>
      {id && emails[id] && <span className="text-muted-foreground"> · {emails[id]}</span>}
    </>
  );

  return (
    <li
      className={`space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0 ${handled ? "opacity-50" : ""}`}
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <AppIcon name="chat" className="inline size-3.5 -translate-y-px" /> {orgName} ·{" "}
          <span className="font-medium text-foreground">{t(REPORT_REASON_KEYS[r.reason] ?? r.reason)}</span>
        </span>
        <span className="shrink-0 tabular-nums">{formatDateTime(r.created_at, timezone, locale)}</span>
      </div>
      {r.comment && <p className="whitespace-pre-wrap text-sm">{r.comment}</p>}
      {snapshot && (
        <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 text-sm text-muted-foreground">
          {folded ? `${snapshot.slice(0, SNAPSHOT_FOLD)}…` : snapshot}
          {folded && (
            <button type="button" onClick={() => setExpanded(true)} className="ml-1 text-xs text-accent hover:underline">
              {t("showMore")}
            </button>
          )}
        </blockquote>
      )}
      <div className="space-y-0.5 text-xs text-muted-foreground">
        {r.attachment_count > 0 && <p>{tf("chatReportAttachments", { n: r.attachment_count })}</p>}
        <p>
          {t("chatReportReporter")}: {person(r.reporter_name, r.reporter_id)}
        </p>
        <p>
          {t("chatReportAuthor")}:{" "}
          {r.author_id ? person(r.author_name, r.author_id) : <span>{t("chatReportAuthorErased")}</span>}
        </p>
        <p>{r.messageAlive ? t("chatReportMessageAlive") : t("chatReportMessageGone")}</p>
        {isDemo && <p>{t("chatReportNoEmail")}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-0.5">
        {r.messageAlive && (
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm(t("chatReportDeleteConfirm")))) return;
              run(() => deleteReportedMessage(r.id));
            }}
            className="text-xs font-medium text-danger hover:underline disabled:opacity-50"
          >
            {t("chatReportDelete")}
          </button>
        )}
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => markChatReportHandled(r.id, !handled))}
          className="text-xs text-accent hover:underline disabled:opacity-50"
        >
          {handled ? t("chatReportUnhandle") : t("markHandled")}
        </button>
        {canOpenChat && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                // Тот же вход, что «Войти» в карточке фирмы: журнал, сессия поддержки.
                try {
                  const res = await setActiveOrg(r.organization_id, "");
                  if (!res.ok) {
                    alert(tError(res.error));
                    return;
                  }
                  router.push("/chat");
                } catch (e) {
                  alert(tError(errorCode(e)));
                }
              })
            }
            className="text-xs text-accent hover:underline disabled:opacity-50"
          >
            {t("chatReportOpenChat")}
          </button>
        )}
      </div>
    </li>
  );
}
