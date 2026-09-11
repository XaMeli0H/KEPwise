// src/components/personnel/sick-leave-section.tsx
import { redirect } from "next/navigation";
import { addSickLeave, endSickLeave } from "@/lib/actions/personnel";
import { sickLeaveStats } from "@/lib/personnel/sick-leave";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SickLeave } from "@/types/database";

export function SickLeaveSection({
  employeeId,
  leaves,
  today,
  locale,
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  employeeId: string;
  leaves: SickLeave[];
  today: string;
  locale: Locale;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  const stats = sickLeaveStats(leaves, today);

  async function add(formData: FormData) {
    "use server";
    await addSickLeave({
      employee_id: employeeId,
      starts_on: String(formData.get("starts_on") ?? "").trim(),
      ends_on: String(formData.get("ends_on") ?? "").trim() || null,
      note: String(formData.get("note") ?? "").trim(),
    });
    if (returnTo) redirect(returnTo);
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{t(locale, "sickLeaves")}</p>
        <span className="text-xs text-muted-foreground">
          {stats.episodes} · {stats.totalDays}d
          {stats.currentlyOff ? ` · ${t(locale, "currentlyOff")}` : ""}
        </span>
      </div>

      <ul className="space-y-2">
        {leaves.length === 0 && <li className="text-sm text-muted-foreground">—</li>}
        {leaves.map((leave) => (
          <li
            key={leave.id}
            className="flex items-center justify-between rounded-xl border border-border p-3 text-sm"
          >
            <span>
              {t(locale, "sickFrom")} {leave.starts_on}{" "}
              {leave.ends_on
                ? `${t(locale, "sickUntil")} ${leave.ends_on}`
                : `(${t(locale, "ongoing")})`}
            </span>
            {canEdit && !leave.ends_on && (
              <form
                action={async () => {
                  "use server";
                  await endSickLeave({
                    id: leave.id,
                    employee_id: employeeId,
                    // Compute now (not the render-time `today`) so a tab left
                    // open across midnight still closes with the real date.
                    ends_on: new Date().toISOString().slice(0, 10),
                  });
                }}
              >
                <button
                  type="submit"
                  className="text-xs text-blue-600 hover:underline"
                >
                  {t(locale, "endSickLeave")}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
        </>
      )}

      {showAdd && canEdit && (
      <form action={add} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
        {/* Подпись нужна, только когда форма стоит под списком: на отдельном
            экране заголовок уже есть в шапке, и второй читается как ошибка. */}
        {showList && (
          <p className="text-xs font-semibold text-muted-foreground">
            {t(locale, "addSickLeave")}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="starts_on">{t(locale, "sickFrom")}</Label>
            <Input id="starts_on" name="starts_on" type="date" required />
          </div>
          <div>
            <Label htmlFor="ends_on">{t(locale, "sickUntil")}</Label>
            <Input id="ends_on" name="ends_on" type="date" />
          </div>
        </div>
        <div>
          <Label htmlFor="note">{t(locale, "note")}</Label>
          <Input id="note" name="note" />
        </div>
        <SubmitButton className="w-full">
          {t(locale, "save")}
        </SubmitButton>
      </form>
      )}
    </section>
  );
}
