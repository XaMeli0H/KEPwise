"use client";

import { useState, useTransition } from "react";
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
  member,
  viewerIsOwner,
  email,
  inviteAccepted,
  depots = [],
  depotIds = [],
}: {
  member: OrganizationMember;
  viewerIsOwner: boolean;
  email?: string;
  inviteAccepted: boolean;
  /** Депо компании (127); галочки показываем, когда их больше одного. */
  depots?: DepotInfo[];
  /** Депо с доступом у этого человека. */
  depotIds?: string[];
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [access, setAccess] = useState<ModuleAccess>(member.module_access ?? {});
  const [mine, setMine] = useState<string[]>(depotIds);
  const [depotError, setDepotError] = useState("");
  const [twoFaReset, setTwoFaReset] = useState(false);
  const [inviteResent, setInviteResent] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const { confirm, dialog } = useConfirm();

  // Каждое изменение сразу сохраняется на сервере (как и раньше). Депо
  // уходят тем же вызовом: права и доступ к депо — одна функция базы.
  function apply(next: ModuleAccess, nextDepots: string[] = mine) {
    setAccess(next);
    start(async () => {
      try {
        await updateMemberAccess(member.id, next, nextDepots);
      } catch (e) {
        // errorCode читает digest: в проде message стёрт (ActionError, 11.09).
        setDepotError(tError(errorCode(e)));
      }
    });
  }

  function toggleDepot(id: string, on: boolean) {
    setDepotError("");
    const next = on ? [...new Set([...mine, id])] : mine.filter((d) => d !== id);
    // Последнее депо снять нельзя: без единого депо человек не входит никуда.
    if (next.length === 0) {
      setDepotError(t("depotAtLeastOne"));
      return;
    }
    setMine(next);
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

  return (
    <div className="space-y-2">
      <ModuleAccessPicker value={access} onChange={(next) => apply(next)} disabled={pending} />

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
          {depotError && <p className="mt-1 text-xs text-danger">{depotError}</p>}
        </div>
      )}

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
        <CredentialField
          label={t("accountEmail")}
          type="email"
          initial={email ?? ""}
          action={(v) => changeMemberEmail(member.id, v)}
        />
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
            onClick={() => start(() => setMemberActive(member.id, false))}
            className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
          >
            {t("deactivate")}
          </button>
          {/* Потерян телефон: сброс факторов, при следующем заходе в раздел — настройка заново. */}
          <button
            type="button"
            disabled={pending || twoFaReset}
            onClick={async () => {
              if (!(await confirm(t("twoFaResetConfirm")))) return;
              start(async () => {
                const res = await resetMemberTwoFa(member.id);
                if (res.ok) setTwoFaReset(true);
              });
            }}
            className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
          >
            {twoFaReset ? `✓ ${t("twoFaResetDone")}` : t("twoFaReset")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm(t("deleteAccountConfirm")))) return;
              start(async () => {
                await deleteMember(member.id);
              });
            }}
            className="text-xs text-danger hover:underline disabled:opacity-50"
          >
            {t("deleteAccount")}
          </button>
        </div>
      </div>
      {dialog}
    </div>
  );
}
