"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import {
  grantEmployeeAccess,
  linkEmployeeAccount,
  unlinkEmployeeAccess,
} from "@/lib/actions/team";
import { type ModuleAccess } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { ModuleAccessPicker } from "@/components/team/module-access-picker";

export function EmployeeAccessSection({
  employeeId,
  employeeName,
  employeeEmail,
  linked,
  archived = false,
  linkedElsewhere = null,
  unlinkedMembers,
  canManage,
  selfDeletedAt = null,
}: {
  employeeId: string;
  employeeName: string;
  /** Контактная почта из карточки (178) — подставляется в форму, но не решает за человека. */
  employeeEmail: string;
  linked: { email: string; isActive: boolean; accessSummary: string } | null;
  /** Сотрудник в архиве: отключённый вход там — норма, подсказка о возврате не нужна. */
  archived?: boolean;
  /**
   * Аккаунт привязан, но членство — в другой локации (человек переехал, S2-M3).
   * `location` — её имя, если смотрящий в ней состоит; иначе null.
   */
  linkedElsewhere?: { email: string; location: string | null } | null;
  unlinkedMembers: { memberId: string; email: string; fullName: string }[];
  canManage: boolean;
  /**
   * Человек сам удалил аккаунт (273): дата уже в формате локали. Карточка цела,
   * доступа нет не по ошибке — строка говорит это кадровику; «Выдать доступ» работает.
   */
  selfDeletedAt?: string | null;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<null | "create" | "link">(null);
  const [name, setName] = useState(employeeName);
  // Подставляем контактную почту из карточки: чаще всего доступ выдают на неё,
  // а печатать адрес заново — лишний повод ошибиться буквой. Поле остаётся
  // обычным, адрес можно заменить: приглашение уйдёт на тот, что в поле.
  const [email, setEmail] = useState(employeeEmail);
  const [access, setAccess] = useState<ModuleAccess>({});
  const [selectedMember, setSelectedMember] = useState("");
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");

  // Неизвестную ошибку маскируем generic-текстом, но не теряем — в консоль.
  // Через `tError`: коды вроде `subscription_read_only` переводятся псевдонимом
  // (F-R2, 27.09); прежний путь через белый список показывал бы сам код.
  function showError(key?: string) {
    setError(tError(key ?? "error"));
  }

  const suggestion = !linked
    ? unlinkedMembers.find(
        (m) => m.email && m.fullName.trim().toLowerCase() === employeeName.trim().toLowerCase(),
      )
    : undefined;

  function runLink(memberId: string) {
    setError("");
    start(async () => {
      const res = await linkEmployeeAccount(employeeId, memberId);
      if (!res.ok) showError(res.error);
      else setMode(null);
    });
  }

  function runUnlink() {
    setError("");
    start(async () => {
      const res = await unlinkEmployeeAccess(employeeId);
      if (!res.ok) showError(res.error);
      // Аккаунт отвязан — баннер «приглашение отправлено» больше не про эту секцию.
      else setSentTo("");
    });
  }

  function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setError("");
    start(async () => {
      const res = await grantEmployeeAccess({
        employeeId,
        fullName: name,
        email,
        moduleAccess: access,
      });
      // Приглашение могло уйти даже при неудачной привязке — не врём, что ничего не было.
      if (res.invited) setSentTo(email.trim());
      if (!res.ok) {
        showError(res.error);
        return;
      }
      setMode(null);
    });
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-2 text-sm font-medium"><AppIcon name="key" className="inline size-4 -translate-y-px" /> {t("appAccessSection")}</p>

      {!linked && !linkedElsewhere && selfDeletedAt && (
        <p className="mb-2 text-xs text-muted-foreground">{t("accountSelfDeletedAt").replace("{date}", selfDeletedAt)}</p>
      )}

      {linked ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {linked.email && <span className="text-sm font-medium">{linked.email}</span>}
            {!linked.isActive && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {t("accountInactive")}
              </span>
            )}
          </div>
          {linked.accessSummary && (
            <p className="text-xs text-muted-foreground">{linked.accessSummary}</p>
          )}
          {/* Человек снова в штате, а вход отключён — чаще всего закрыт при
              увольнении (197). Восстановление доступ не возвращает (решение
              владельца 28.09): говорим, где вернуть, а не молчим. */}
          {!linked.isActive && !archived && (
            <p className="text-xs text-warning">{t("accountClosedRestoreHint")}</p>
          )}
          {canManage && (
            <div className="flex items-center gap-4 pt-1">
              <Link href="/settings/team" className="text-xs text-accent hover:underline">
                {t("team")} →
              </Link>
              <button
                type="button"
                disabled={pending}
                onClick={runUnlink}
                className="text-xs text-danger hover:underline disabled:opacity-50"
              >
                {t("unlinkAccountBtn")}
              </button>
            </div>
          )}
        </div>
      ) : linkedElsewhere ? (
        <div className="space-y-1">
          {linkedElsewhere.email && <p className="text-sm font-medium">{linkedElsewhere.email}</p>}
          <p className="text-xs text-muted-foreground">
            {linkedElsewhere.location
              ? t("accountOtherLocation").replace("{location}", linkedElsewhere.location)
              : t("accountOtherLocationUnknown")}
          </p>
          <div className="flex items-center gap-4 pt-1">
            <Link href="/settings/team" className="text-xs text-accent hover:underline">
              {t("team")} →
            </Link>
            <button
              type="button"
              disabled={pending}
              onClick={runUnlink}
              className="text-xs text-danger hover:underline disabled:opacity-50"
            >
              {t("unlinkAccountBtn")}
            </button>
          </div>
        </div>
      ) : !canManage ? (
        <p className="text-sm text-muted-foreground">{t("noAppAccess")}</p>
      ) : (
        <div className="space-y-3">
          {suggestion && mode === null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
              <p className="text-xs">{t("linkSuggestion").replace("{email}", suggestion.email)}</p>
              <button
                type="button"
                disabled={pending}
                onClick={() => runLink(suggestion.memberId)}
                className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground disabled:opacity-50"
              >
                {t("linkAccountBtn")}
              </button>
            </div>
          )}

          {mode === null && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  setMode("create");
                  setError("");
                }}
                className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
              >
                ＋ {t("createAccountBtn")}
              </button>
              {unlinkedMembers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMode("link");
                    setError("");
                  }}
                  className="flex-1 rounded-full border border-border px-3 py-2 text-sm"
                >
                  {t("linkAccountBtn")}
                </button>
              )}
            </div>
          )}

          {mode === "create" && (
            <form onSubmit={submitCreate} className="space-y-3 rounded-2xl border border-border p-3">
              <input
                className={field}
                placeholder={t("accountName")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <input
                className={field}
                type="email"
                placeholder={t("accountEmail")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <div className="space-y-2 border-t border-border pt-3">
                <ModuleAccessPicker value={access} onChange={setAccess} />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  {t("createAccountBtn")}
                </button>
              </div>
            </form>
          )}

          {mode === "link" && (
            <div className="space-y-3 rounded-2xl border border-border p-3">
              <select
                aria-label={t("linkAccountBtn")}
                className={field}
                value={selectedMember}
                onChange={(e) => setSelectedMember(e.target.value)}
              >
                <option value="">—</option>
                {unlinkedMembers.map((m) => (
                  <option key={m.memberId} value={m.memberId}>
                    {[m.fullName, m.email].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={pending || !selectedMember}
                  onClick={() => runLink(selectedMember)}
                  className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  {t("linkAccountBtn")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {sentTo && (
        <p className="mt-3 rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
          {t("inviteSent").replace("{email}", sentTo)}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
