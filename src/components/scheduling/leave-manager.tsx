// src/components/scheduling/leave-manager.tsx
import { addLeave } from "@/lib/actions/scheduling";
import { ActionError } from "@/lib/actions/action-error";
import { LeaveAddForm, type LeaveAddResult, type LeaveAddSick } from "./leave-add-form";
import { SICK_KIND } from "./sick-kind";
import { LeaveDeleteButton } from "./leave-delete-button";
import { LeaveEmployeeFilter } from "./leave-employee-filter";
import { LeaveSplitHint } from "./leave-split-hint";
import type { VacationWeek } from "@/lib/scheduling/vacation";
import { remainingLabel, type LeaveEmployeeVacation } from "@/lib/scheduling/leave-label";
import { Input, Label, Select } from "@/components/ui/input";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDays } from "@/lib/i18n/datetime";
import type { Leave, LeaveType } from "@/types/database";

const TYPE_KEY: Record<LeaveType, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
  parental: "parentalLeave",
};

export function LeaveManager({
  employees,
  leaves,
  locale,
  returnTo,
  sick,
  showAddForm = true,
  showList = true,
  filterEmployeeId = "",
  canEdit = true,
  vacationWeek,
  holidays,
}: {
  /**
   * Остаток отпуска (спек 01.10): текущий год с переносом, следующий год и
   * дата якоря — для подписи в списке и подсказки «за свой счёт». Без полей
   * отпуска — подписи и подсказки нет.
   */
  employees: ({ id: string; full_name: string; employedUntil?: string | null } & Partial<LeaveEmployeeVacation>)[];
  leaves: Leave[];
  locale: Locale;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  /**
   * Больничный пунктом в списке «Вид» (13.10). Не передан — пункта нет:
   * провайдеру больничные закрыты (ст. 9 DSGVO), и пункт обещал бы отказ.
   */
  sick?: Pick<LeaveAddSick, "orgId" | "withoutScan" | "cardAccess">;
  showAddForm?: boolean;
  showList?: boolean;
  filterEmployeeId?: string;
  canEdit?: boolean;
  /** Какие дни списываются из отпуска — настройка компании (134). */
  vacationWeek?: VacationWeek;
  /** Праздники земли (148), ISO-даты. */
  holidays?: string[];
}) {
  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));
  // «Name · noch 20 Tage (4 aus 2026)»; перенос неизвестен — «(Rest 2026 ?)».
  const optionLabel = (e: (typeof employees)[number]) => {
    const label = e.remaining == null && !e.notYet ? null : remainingLabel({
      year: e.year ?? null,
      remaining: e.remaining ?? null,
      notYet: e.notYet ?? false,
      exited: e.exited ?? false,
      remainingNext: e.remainingNext ?? null,
      nextCarryLinked: e.nextCarryLinked ?? false,
      carryFrom: e.carryFrom ?? null,
      carryLeft: e.carryLeft ?? null,
      carryUnknown: e.carryUnknown ?? false,
      anchorDate: e.anchorDate ?? null,
    });
    if (!label) return e.full_name;
    const params: Record<string, string> = {};
    for (const [k, n] of Object.entries(label.params)) params[k] = k === "year" ? String(n) : formatDays(n, locale);
    return `${e.full_name} · ${tFormat(locale, label.key, params)}`;
  };

  // Most recent first; при выборе сотрудника — только его отпуска, целиком (без сворачивания).
  const sorted = [...leaves]
    .filter((l) => !filterEmployeeId || l.employee_id === filterEmployeeId)
    .sort((a, b) => (b.starts_on ?? "").localeCompare(a.starts_on ?? ""));
  const visible = filterEmployeeId ? sorted : sorted.slice(0, 5);
  const rest = filterEmployeeId ? [] : sorted.slice(5);

  async function add(formData: FormData): Promise<LeaveAddResult> {
    "use server";
    // Больничный сохраняет сама форма через `addSickLeave`; сюда он не приходит.
    if (formData.get("leave_type") === SICK_KIND) return { error: "errFieldMissing" };
    try {
      await addLeave({
        employee_id: String(formData.get("employee_id") ?? ""),
        leave_type: String(formData.get("leave_type")) as LeaveType,
        starts_on: String(formData.get("starts_on") ?? ""),
        ends_on: String(formData.get("ends_on") ?? ""),
        status: "approved",
      });
    } catch (e) {
      // Отказ с кодом — строкой под кнопкой, ввод остаётся (S1-M4). Прочее —
      // как раньше, на экран ошибки: там не код, а сбой.
      if (e instanceof ActionError) return { error: e.digest };
      throw e;
    }
    if (returnTo) return { back: returnTo };
  }

  const row = (l: Leave) => (
    <li
      key={l.id}
      className="flex items-center justify-between rounded-xl border border-border p-3 text-sm"
    >
      <div>
        <p className="font-medium">{nameById.get(l.employee_id) ?? l.employee_id}</p>
        <p className="text-xs text-muted-foreground">
          {t(locale, TYPE_KEY[l.leave_type])} · {formatDate(l.starts_on, null, locale)} – {formatDate(l.ends_on, null, locale)} ·{" "}
          {t(locale, l.status === "approved" ? "statusApproved" : "statusPlanned")}
        </p>
      </div>
      {canEdit && (
        <div className="flex items-center gap-2">
          <LeaveDeleteButton id={l.id} />
        </div>
      )}
    </li>
  );

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t(locale, "scheduling")}</p>
      </div>
      <div className="mb-3">
        <LeaveEmployeeFilter employees={employees} current={filterEmployeeId} />
      </div>

      {sorted.length === 0 ? (
        <p className="mb-4 text-sm text-muted-foreground">{t(locale, "noLeaves")}</p>
      ) : (
        <>
          <ul className="mb-2 space-y-2">{visible.map(row)}</ul>
          {rest.length > 0 && (
            <details className="mb-4 group">
              <summary className="cursor-pointer list-none py-1 text-sm text-muted-foreground hover:text-foreground">
                {t(locale, "showMore")} ({rest.length})
                <span className="ml-1 inline-block transition-transform group-open:rotate-90">›</span>
              </summary>
              <ul className="mt-2 space-y-2">{rest.map(row)}</ul>
            </details>
          )}
        </>
      )}
        </>
      )}

      {showAddForm && (
      <LeaveAddForm
        action={add}
        submitLabel={t(locale, "save")}
        sick={
          sick && {
            ...sick,
            // В календарь — сразу к списку больничных: там запись, которую
            // только что завели, с кнопками «закрыть» и «удалить».
            returnTo: returnTo === "/scheduling" ? "/scheduling#sick-leaves" : returnTo,
            // Тот же сотрудник, что выбран в списке при открытии формы.
            initialEmployeeId: filterEmployeeId || employees[0]?.id || "",
          }
        }
        className={`space-y-3 ${showList ? "border-t border-border pt-3" : ""}`}
      >
        <div className="flex items-center justify-between">
          {showList && (
            <p className="text-xs font-semibold text-muted-foreground">{t(locale, "addLeave")}</p>
          )}
        </div>
        <div>
          <Label htmlFor="employee_id">{t(locale, "name")}</Label>
          {/* Пустой обязательный список читается как поломка интерфейса, а
              «Сохранить» браузер молча блокирует. Говорим, чего не хватает. */}
          {employees.length === 0 && (
            <p className="text-sm text-muted-foreground">{t(locale, "emptyNoEmployeesHint")}</p>
          )}
          <Select id="employee_id" name="employee_id" required disabled={employees.length === 0} defaultValue={filterEmployeeId || undefined}>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {/* Остаток прямо в списке: решение «дать отпуск» принимают
                    здесь, а цифра до сих пор жила только в карточке. */}
                {optionLabel(e)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="leave_type">{t(locale, "leaveType")}</Label>
          <Select id="leave_type" name="leave_type" defaultValue="vacation">
            <option value="vacation">{t(locale, "vacation")}</option>
            <option value="unpaid">{t(locale, "unpaid")}</option>
            <option value="other">{t(locale, "otherLeave")}</option>
            <option value="parental">{t(locale, "parentalLeave")}</option>
            {sick && <option value={SICK_KIND}>{t(locale, "leaveTypeSick")}</option>}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="starts_on">{t(locale, "leaveFrom")}</Label>
            <Input id="starts_on" name="starts_on" type="date" required holidays={holidays} range={{ with: "ends_on", role: "start" }} />
          </div>
          <div>
            <Label htmlFor="ends_on">{t(locale, "leaveUntil")}</Label>
            {/* С больничным в списке «по» бывает пустым («ещё болеет»); у отпуска
                пустое «по» отбивает сама форма. */}
            <Input id="ends_on" name="ends_on" type="date" required={!sick} holidays={holidays} range={{ with: "starts_on", role: "end" }} />
          </div>
        </div>
        <LeaveSplitHint
          balanceById={Object.fromEntries(
            employees.map((e) => [
              e.id,
              {
                year: e.year ?? null,
                remaining: e.remaining ?? null,
                next: e.remainingNext ?? null,
                nextCarryLinked: e.nextCarryLinked ?? false,
                anchorDate: e.anchorDate ?? null,
                carryUnknown: e.carryUnknown ?? false,
                notYet: e.notYet ?? false,
              },
            ]),
          )}
          leavingById={Object.fromEntries(employees.map((e) => [e.id, e.employedUntil ?? null]))}
          week={vacationWeek}
          holidays={holidays}
        />
      </LeaveAddForm>
      )}
    </section>
  );
}
