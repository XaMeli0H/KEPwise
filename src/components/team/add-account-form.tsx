"use client";

import { useState } from "react";
import Link from "next/link";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { AppIcon } from "@/components/ui/app-icon";
import { addLinkedTeamMember, grantEmployeeAccess } from "@/lib/actions/team";
import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { reportActionError } from "@/lib/i18n/action-errors";
import { ModuleAccessPicker } from "@/components/team/module-access-picker";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import { inviteInitialAccess } from "@/lib/team/grant-limits";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import type { AccessCandidate } from "@/lib/team/access-candidates";

export function AddAccountForm({
  viewerIsOwner,
  depots = [],
  currentDepotId,
  hiddenModules = [],
  grantCeiling = null,
  linkedCandidates = [],
  employeeCandidates = [],
  employeesHidden = false,
}: {
  viewerIsOwner: boolean;
  /** Модули, которых у фирмы нет (180) — пикер их не предлагает. */
  hiddenModules?: readonly string[];
  /** Депо компании (127): выбор показываем, когда их больше одного. */
  depots?: DepotInfo[];
  currentDepotId?: string;
  /** Потолок «Выдать все права» — права выдающего; null — админ или владелец. */
  grantCeiling?: ModuleAccess | null;
  /** Люди активно связанных фирм (Task 10): выбор вместо ввода почты; пусто — блока нет. */
  linkedCandidates?: { userId: string; name: string; companyName: string }[];
  /**
   * Сотрудники без аккаунта и не в архиве (17.10): доступ выдаётся только выбором
   * из них — аккаунт сразу привязывается к карточке. null — список не прочитался.
   */
  employeeCandidates?: AccessCandidate[] | null;
  /** Сотрудники в компании есть, но смотрящему их не видно — «нет права», а не «все с доступом». */
  employeesHidden?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [depotIds, setDepotIds] = useState<string[]>(currentDepotId ? [currentDepotId] : []);
  const [pending, start] = useGuardedSubmit();
  const [employeeId, setEmployeeId] = useState("");
  const [email, setEmail] = useState("");
  // Пустой набор = ИИ включён; у выдающего без ИИ это гарантированный отказ
  // (QA 28.09, дефект 9) — стартуем с «ИИ выключен».
  const [access, setAccess] = useState<ModuleAccess>(() => inviteInitialAccess(grantCeiling));
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");
  // Существующий аккаунт добавлен членством, письма не было (23.09): сказать
  // «приглашение отправлено» тут значило бы отправить человека ждать письма.
  const [linkedTo, setLinkedTo] = useState("");
  // «Добавить из фирмы “Б”»: выбранный человек вместо имени и почты; письма нет.
  const [pickedId, setPickedId] = useState("");
  const [addedName, setAddedName] = useState("");
  const picked = linkedCandidates.find((c) => c.userId === pickedId) ?? null;
  const companies = [...new Set(linkedCandidates.map((c) => c.companyName))];
  const employees = employeeCandidates ?? [];
  const employee = employees.find((c) => c.id === employeeId) ?? null;
  const depotName = new Map(depots.map((d) => [d.id, depotLabel(d, t("depotHead"))]));
  const employeeOptions: ComboboxOption[] = employees.map((c) => {
    // Локацию показываем, когда их несколько: тёзки из разных депо различимы.
    const hint = [c.employeeCode, depots.length > 1 ? depotName.get(c.organizationId) : null].filter(Boolean).join(" · ");
    return {
      value: c.id,
      label: c.name,
      searchText: [c.name, c.employeeCode ?? "", c.email].join(" ").toLowerCase(),
      ...(hint ? { hint } : {}),
    };
  });

  function pickEmployee(id: string) {
    setEmployeeId(id);
    const c = employees.find((x) => x.id === id);
    if (!c) return;
    // Почта из карточки — подсказка, а не решение: поле остаётся правимым.
    setEmail(c.email);
    // Доступ по умолчанию — в локации, где живёт карточка.
    if (depots.length > 1) setDepotIds([c.organizationId]);
  }

  function setLevel(key: string, value: "" | ModuleLevel) {
    const next: ModuleAccess = { ...access };
    if (value === "") delete next[key as keyof ModuleAccess];
    else (next as Record<string, ModuleLevel>)[key] = value;
    setAccess(next);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked && (!employee || !email.trim())) return;
    setError("");
    // Как в правке члена: хотя бы одно депо. Иначе action молча брал текущее.
    if (depots.length > 1 && depotIds.length === 0 && access.admin !== "edit") {
      setError(t("depotAtLeastOne"));
      return;
    }
    if (picked) {
      start(async () => {
        const res = await addLinkedTeamMember({ userId: picked.userId, moduleAccess: access, depotIds });
        if (!res.ok) {
          setError(t(reportActionError(res.error)));
          return;
        }
        setAddedName(picked.name);
        setOpen(false);
        setPickedId("");
        setAccess(inviteInitialAccess(grantCeiling));
      });
      return;
    }
    if (!employee) return;
    start(async () => {
      const res = await grantEmployeeAccess({ employeeId: employee.id, email, moduleAccess: access, depotIds });
      const invitedEmail = email.trim();
      // Письмо могло уйти и при последующем сбое (например, вставки членства) —
      // не врём, что ничего не произошло, иначе админ заведёт второй аккаунт.
      if (res.invited) setSentTo(invitedEmail);
      if (res.ok && !res.invited) setLinkedTo(invitedEmail);
      if (!res.ok) {
        setError(t(reportActionError(res.error)));
        return;
      }
      setOpen(false);
      setEmployeeId("");
      setEmail("");
      setAccess(inviteInitialAccess(grantCeiling));
    });
  }

  if (!open) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setSentTo("");
            setLinkedTo("");
            setAddedName("");
          }}
          className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          ＋ {t("addAccount")}
        </button>
        {sentTo && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("inviteSent").replace("{email}", sentTo)}
          </p>
        )}
        {linkedTo && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("accountLinkedExisting").replace("{email}", linkedTo)}
          </p>
        )}
        {addedName && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("lnkTeamAdded").replace("{name}", addedName)}
          </p>
        )}
      </div>
    );
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-border bg-card p-4">
      {linkedCandidates.length > 0 && (
        <select
          aria-label={companies.length === 1 ? t("lnkTeamFromCompany").replace("{company}", companies[0]) : t("lnkTeamFromLinked")}
          className={field}
          value={pickedId}
          onChange={(e) => setPickedId(e.target.value)}
        >
          <option value="">
            {companies.length === 1 ? t("lnkTeamFromCompany").replace("{company}", companies[0]) : t("lnkTeamFromLinked")}
          </option>
          {companies.map((company) => (
            <optgroup key={company} label={company}>
              {linkedCandidates
                .filter((c) => c.companyName === company)
                .map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      )}
      {picked ? (
        <p className="text-xs text-muted-foreground">{t("lnkTeamNoMail")}</p>
      ) : (
        <div className="space-y-2">
          {employeeCandidates === null ? (
            <p className="text-xs text-danger">{t("teamPickEmployeeFailed")}</p>
          ) : employeesHidden ? (
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{t("teamPickEmployeeNoRight")}</p>
          ) : employees.length === 0 ? (
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{t("teamPickEmployeeEmpty")}</p>
          ) : (
            <Combobox options={employeeOptions} value={employeeId} onChange={pickEmployee} placeholder={t("teamPickEmployee")} />
          )}
          {!employeesHidden && <p className="text-xs text-muted-foreground">
            {t("teamPickEmployeeMissing")}{" "}
            <Link href="/employees/new" className="font-medium text-accent underline underline-offset-2">
              {t("teamPickEmployeeCreateCard")}
            </Link>
          </p>}
          {employee && (
            <>
              <input
                className={field}
                type="email"
                aria-label={t("accountEmail")}
                placeholder={t("accountEmail")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">{t("inviteHintEmail")}</p>
            </>
          )}
        </div>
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
                    checked={depotIds.includes(d.id)}
                    onChange={(e) =>
                      setDepotIds((prev) => (e.target.checked ? [...new Set([...prev, d.id])] : prev.filter((x) => x !== d.id)))
                    }
                  />
                  {depotLabel(d, t("depotHead"))}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="space-y-2 border-t border-border pt-3">
        <ModuleAccessPicker value={access} onChange={setAccess} hidden={hiddenModules} ceiling={grantCeiling} />
        {viewerIsOwner && (
          <label className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm font-medium">
            <span><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t("adminArea")}</span>
            <input
              type="checkbox"
              className="size-5"
              checked={access.admin === "edit"}
              onChange={(e) => setLevel("admin", e.target.checked ? "edit" : "")}
            />
          </label>
        )}
      </div>

      {linkedTo && (
        <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
          {t("accountLinkedExisting").replace("{email}", linkedTo)}
        </p>
      )}
      {sentTo && (
        <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
          {t("inviteSent").replace("{email}", sentTo)}
        </p>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending || (!picked && (!employee || !email.trim()))}
          className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("addAccount")}
        </button>
      </div>
    </form>
  );
}
