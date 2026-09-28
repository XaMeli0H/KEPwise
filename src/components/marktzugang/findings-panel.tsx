"use client";

// Блок «Проверки» (этап 4): находки правил с серьёзностью, ссылкой на документ
// и «Не относится…» с причиной; отклонённые — свёрнуто, с «Вернуть». Тексты
// собирает сервер (`finding-view.ts`).
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dismissMaFinding, revokeMaDismissal } from "@/lib/actions/marktzugang";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { FindingItem } from "@/lib/marktzugang/finding-view";

const SEVERITY_STYLE = {
  critical: "border-danger/40 bg-danger/10",
  warning: "border-warning/40 bg-warning/10",
  info: "border-border bg-muted/40",
} as const;
const SEVERITY_KEY = { critical: "maSeverityCritical", warning: "maSeverityWarning", info: "maSeverityInfo" } as const;

export function MaFindingsPanel({
  items,
  title,
  hint,
  showDocLink = true,
}: {
  items: FindingItem[];
  title: string;
  hint?: string;
  showDocLink?: boolean;
}) {
  const { tf } = useI18n();
  const open = items.filter((i) => !i.dismissal);
  const dismissed = items.filter((i) => i.dismissal);
  if (items.length === 0) return null;
  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{title}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <ul className="space-y-2">
        {open.map((i) => (
          <FindingRow key={i.key} item={i} showDocLink={showDocLink} />
        ))}
      </ul>
      {dismissed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">{tf("maDismissedTitle", { count: dismissed.length })}</summary>
          <ul className="mt-2 space-y-2">
            {dismissed.map((i) => (
              <DismissedRow key={i.key} item={i} />
            ))}
          </ul>
        </details>
      )}

    </section>
  );
}

function FindingRow({ item, showDocLink }: { item: FindingItem; showDocLink: boolean }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <li className={`rounded-xl border p-3 ${SEVERITY_STYLE[item.severity]}`}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {t(SEVERITY_KEY[item.severity])}
        {item.docLabel ? ` · ${item.docLabel}` : ""}
      </p>
      <p className="text-sm">{item.text}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {showDocLink && item.docHref && (
          <Link prefetch={false} href={item.docHref} className="font-medium text-accent hover:underline">
            {t("maOpenDocument")}
          </Link>
        )}
        {item.canDismiss && !editing && (
          <button type="button" className="text-muted-foreground hover:underline" onClick={() => setEditing(true)}>
            {t("maDismissAction")}
          </button>
        )}
        {item.adminOnly && <span className="text-muted-foreground">{t("maDismissAdminHint")}</span>}
      </div>
      {editing && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start(async () => {
              try {
                await dismissMaFinding({ ...item.action, reason });
                setEditing(false);
                router.refresh();
              } catch (err) {
                setError(tError(errorCode(err) ?? "error"));
              }
            });
          }}
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={`dismiss-${item.key}`} className="text-xs text-muted-foreground">
              {t("maDismissReason")}
            </label>
            <Input
              id={`dismiss-${item.key}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("maDismissReasonHint")}
              minLength={3}
              maxLength={500}
              required
            />
          </div>
          <Button type="submit" variant="secondary" loading={pending}>
            {t("maDismissSave")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
            {t("cancel")}
          </Button>
        </form>
      )}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </li>
  );
}

function DismissedRow({ item }: { item: FindingItem }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className="rounded-xl border border-border p-3">
      <p className="text-sm text-muted-foreground line-through decoration-muted-foreground/40">{item.text}</p>
      <p className="text-xs text-muted-foreground">{item.dismissal!.line}</p>
      {/* Вернуть — тот, кто может и отклонить: решение админа кадровик не снимает. */}
      {item.canDismiss && (
        <button
          type="button"
          disabled={pending}
          className="mt-1 text-xs font-medium text-accent hover:underline"
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                await revokeMaDismissal({ id: item.dismissal!.id });
                router.refresh();
              } catch (err) {
                setError(tError(errorCode(err) ?? "error"));
              }
            })
          }
        >
          {t("maRevokeDismissal")}
        </button>
      )}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </li>
  );
}
