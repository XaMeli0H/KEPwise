"use client";

import { useState, useTransition } from "react";
import type { MemberEmailState } from "@/lib/team/member-email";
import { AppIcon } from "@/components/ui/app-icon";
import {
  updateMemberAccess,
  setMemberActive,
  resendMemberInvite,
  resetMemberTwoFa,
  changeMemberEmail,
  deleteMember,
} from "@/lib/actions/team";
import { type ModuleAccess, type ModuleLevel, type OrganizationMember } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { errorCode, reportActionError } from "@/lib/i18n/action-errors";
import { CredentialField } from "@/components/settings/credential-field";
import { ModuleAccessPicker } from "@/components/team/module-access-picker";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";

export function MemberAccessForm({
  canEdit = true,
  lockedReason,
  viewerIsAdmin = false,
  member,
  viewerIsOwner,
  email,
  inviteAccepted,
  emailState = "unknown",
  depots = [],
  depotIds = [],
  hiddenModules = [],
  grantCeiling = null,
}: {
  /** Модули, которых у фирмы нет (180) — пикер их не предлагает. */
  hiddenModules?: readonly string[];
  /**
   * Можно ли менять этого человека (B3/149): без права «изменять», на своей
   * строке и на админе у не-админа — только просмотр, без кнопок.
   */
  canEdit?: boolean;
  /** Ключ словаря: почему строка закрыта (своя, админ, владелец). */
  lockedReason?: string;
  /**
   * Почта входа и сброс 2FA — только админу: это ключи к чужому аккаунту, и
   * лимитом выдачи их не ограничить (прогон 14.09, захват аккаунта).
   */
  viewerIsAdmin?: boolean;
  member: OrganizationMember;
  viewerIsOwner: boolean;
  email?: string;
  inviteAccepted: boolean;
  /**
   * "editable" — человек ещё ни разу не входил (или смотрит поддержка платформы): админ может
   * исправить опечатку в адресе приглашения. "self" — уже входил: почту меняет сам в «Моём
   * профиле» (решение владельца 13.11.2026). "unknown" — Auth не ответил: поля нет, и экран
   * ничего не утверждает. Сервер держит то же правило (`changeMemberEmail`).
   */
  emailState?: MemberEmailState;
  /** Депо компании (127); галочки показываем, когда их больше одного. */
  depots?: DepotInfo[];
  /** Депо с доступом у этого человека. */
  depotIds?: string[];
  /** Потолок «Выдать все права» — права выдающего; null — админ или владелец. */
  grantCeiling?: ModuleAccess | null;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [access, setAccess] = useState<ModuleAccess>(member.module_access ?? {});
  const [mine, setMine] = useState<string[]>(depotIds);
  // Ошибка любого действия формы — показываем всегда, а не только в блоке
  // локаций: в компании с одной локацией отказ «выдать больше, чем есть» был
  // не виден вовсе (B5).
  const [error, setError] = useState("");
  const [twoFaReset, setTwoFaReset] = useState(false);
  const [inviteResent, setInviteResent] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const { confirm, dialog } = useConfirm();
  // Набор прав ДО последнего «Выдать все права» / «Снять все» (QA 28.09, дефект 4):
  // кнопка сохраняет сразу, а журнал пишет лишь названия разделов — прежние
  // уровни иначе не восстановить. Живёт до следующей правки или ухода со страницы.
  const [undoAccess, setUndoAccess] = useState<ModuleAccess | null>(null);

  // Каждое изменение сразу сохраняется на сервере (как и раньше). Депо
  // уходят тем же вызовом: права и доступ к депо — одна функция базы.
  function apply(next: ModuleAccess, nextDepots: string[] = mine, onSaved?: () => void) {
    const prevAccess = access;
    const prevDepots = mine;
    setError("");
    setUndoAccess(null);
    setAccess(next);
    setMine(nextDepots);
    start(async () => {
      try {
        await updateMemberAccess(member.id, next, nextDepots);
        onSaved?.();
      } catch (e) {
        // Отказ — вернуть селекты к сохранённому: иначе до перезагрузки экран
        // показывает право, которого у человека нет (B5).
        setAccess(prevAccess);
        setMine(prevDepots);
        // errorCode читает digest: в проде message стёрт (ActionError, 11.09).
        setError(tError(errorCode(e)));
      }
    });
  }

  /** Действие с ответом `{ ok, error }` или исключением — причина словами. */
  function runAction(fn: () => Promise<{ ok: boolean; error?: string } | void>, onOk?: () => void) {
    setError("");
    start(async () => {
      try {
        const res = await fn();
        if (res && !res.ok) setError(t(reportActionError(res.error)));
        else onOk?.();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  function toggleDepot(id: string, on: boolean) {
    setError("");
    const next = on ? [...new Set([...mine, id])] : mine.filter((d) => d !== id);
    // Последнее депо снять нельзя: без единого депо человек не входит никуда.
    if (next.length === 0) {
      setError(t("depotAtLeastOne"));
      return;
    }
    apply(access, next);
  }

  function setLevel(key: string, value: "" | ModuleLevel) {
    const next: ModuleAccess = { ...access };
    if (value === "") delete next[key as keyof ModuleAccess];
    else (next as Record<string, ModuleLevel>)[key] = value;
    apply(next);
  }

  // Владелец — всегда полный доступ, права не редактируются.
  if (member.is_owner) {
    return (
      <div>
        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
          ★ {t("owner")}
        </span>
        <p className="mt-2 text-xs text-muted-foreground">{t("ownerFullAccess")}</p>
      </div>
    );
  }

  // Только просмотр: права видны, кнопок нет, причина одной строкой.
  if (!canEdit) {
    return (
      <div className="space-y-2">
        {lockedReason && <p className="text-xs text-muted-foreground">{t(lockedReason)}</p>}
        <ModuleAccessPicker value={access} onChange={() => {}} disabled hidden={hiddenModules} />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ModuleAccessPicker
        value={access}
        onChange={(next, meta) => {
          // «Отменить» — только когда разом сохранилось: отказанное уже откатил apply.
          const before = access;
          apply(next, mine, meta?.bulk ? () => setUndoAccess(before) : undefined);
        }}
        disabled={pending}
        hidden={hiddenModules}
        ceiling={grantCeiling}
        confirmBulk
      />
      {undoAccess && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl bg-accent/10 px-3 py-2 text-xs">
          <span>{t("accessBulkSaved")}</span>
          <button
            type="button"
            disabled={pending}
            onClick={() => apply(undoAccess)}
            className="font-medium text-accent underline disabled:opacity-50"
          >
            {t("accessBulkUndo")}
          </button>
        </p>
      )}

      {depots.length > 1 && (
        <div className="border-t border-border pt-3">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t("depotAccess")}</p>
          {access.admin === "edit" ? (
            <p className="text-xs text-muted-foreground">{t("depotAccessAll")}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {depots.map((d) => (
                <label key={d.id} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="size-4"
                    disabled={pending}
                    checked={mine.includes(d.id)}
                    onChange={(e) => toggleDepot(d.id, e.target.checked)}
                  />
                  {depotLabel(d, t("depotHead"))}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}

      {viewerIsOwner && (
        <label className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm font-medium">
          <span><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t("adminArea")}</span>
          <input
            type="checkbox"
            className="size-5"
            disabled={pending}
            checked={access.admin === "edit"}
            onChange={(e) => setLevel("admin", e.target.checked ? "edit" : "")}
          />
        </label>
      )}

      <div className="space-y-2 border-t border-border pt-3">
        {viewerIsAdmin && emailState === "editable" ? (
          <CredentialField
            label={t("accountEmail")}
            type="email"
            initial={email ?? ""}
            action={async (v) => {
              const r = await changeMemberEmail(member.id, v);
              // Приглашение было не принято: говорим, ушло ли письмо на новый адрес.
              if (r.ok && r.invited !== undefined) {
                return r.invited
                  ? { ok: true, note: "memberEmailInviteSent" }
                  : { ok: true, note: "memberEmailInviteFailed", noteWarn: true };
              }
              return r;
            }}
          />
        ) : (
          email && <p className="text-xs text-muted-foreground">{t("accountEmail")}: {email}</p>
        )}
        {viewerIsAdmin && emailState === "self" && (
          <p className="text-xs text-muted-foreground">{t("memberEmailSelfHint")}</p>
        )}
        {inviteAccepted ? (
          <p className="text-xs text-muted-foreground">{t("forgotPasswordSelfHint")}</p>
        ) : (
          <div>
            <button
              type="button"
              disabled={pending || inviteResent}
              onClick={() => {
                setInviteError("");
                start(async () => {
                  const res = await resendMemberInvite(member.id);
                  // Молчать об отказе нельзя: кулдаун GoTrue, уже принятое
                  // приглашение или отсутствие service-key иначе выглядят как
                  // «кнопка ничего не делает».
                  if (res.ok) setInviteResent(true);
                  else setInviteError(t(reportActionError(res.error)));
                });
              }}
              className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
            >
              {inviteResent ? `✓ ${t("inviteResent")}` : t("resendInvite")}
            </button>
            {inviteError && <p className="mt-0.5 text-xs text-danger">{inviteError}</p>}
          </div>
        )}
        <div className="flex gap-4 pt-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => runAction(() => setMemberActive(member.id, false))}
            className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
          >
            {t("deactivate")}
          </button>
          {/* Потерян телефон: сброс факторов, при следующем заходе в раздел — настройка заново. */}
          {viewerIsAdmin && (
          <button
            type="button"
            disabled={pending || twoFaReset}
            onClick={async () => {
              if (!(await confirm(t("twoFaResetConfirm")))) return;
              runAction(() => resetMemberTwoFa(member.id), () => setTwoFaReset(true));
            }}
            className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
          >
            {twoFaReset ? `✓ ${t("twoFaResetDone")}` : t("twoFaReset")}
          </button>
          )}
          {/* Удаление сносит аккаунт — только админ (15.09); отключить может и держатель права. */}
          {viewerIsAdmin && (
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm(t("deleteAccountConfirm")))) return;
              runAction(() => deleteMember(member.id));
            }}
            className="text-xs text-danger hover:underline disabled:opacity-50"
          >
            {t("deleteAccount")}
          </button>
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}
