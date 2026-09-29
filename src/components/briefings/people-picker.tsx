"use client";

// Выбор участников ПОИМЁННО (спек 28.09, § 4.4, режим «Сотрудники»).
//
// Кто в списке — `eligibleFor` на дату ведомости: не в архиве, активен, не
// уволен раньше этой даты. Будущий старт НЕ исключает (§ 12 ArbSchG велит
// инструктировать до начала работы) — такой человек идёт с чипом «выходит с …».
// Уволенные и архивные не показываются вовсе, и экран говорит это словами.
//
// Рядом с именем — то, что нужно, чтобы не провести тему дважды по ошибке:
// «подписал …» / «действует до …» из тех же строк охвата, что карта покрытия,
// и «в незакрытой ведомости от …» — такого выбрать нельзя: вторая ведомость на
// ту же тему тому же человеку — дубль в доказательной папке (находка F6).
//
// Люди вне аудитории темы (офис для водительской темы) — свёрнуты ниже:
// провести им можно, но по умолчанию они не мешают.
//
// Подписи — строки с подстановками из серверной страницы: словарь в браузер не
// везём (client-bundle.test.ts).
import { useMemo, useState } from "react";
import Link from "next/link";
import { eligibleFor, startsAfter } from "@/lib/briefings/rules";
import { formatDate } from "@/lib/i18n/datetime";
import { useI18n } from "@/lib/i18n/context";
import type { JobRole } from "@/types/database";
import type { RosterPerson } from "./role-picker";

export interface PeoplePickerLabels {
  /** «Выбрать всех» — вся аудитория темы, кого можно выбрать (29.09). */
  pickAll: string;
  pickAllWithout: string;
  pickNone: string;
  /** «Выбрано: {n}» */
  pickSelected: string;
  /** «подписал {date}» */
  pickSignedOn: string;
  /** «действует до {date}» */
  pickValidUntil: string;
  /** «в незакрытой ведомости от {date}» */
  pickOpen: string;
  pickOpenLink: string;
  /** «выходит с {date}» */
  pickStartsOn: string;
  /** «увольняется {date}» */
  pickLeavesOn: string;
  pickNoSignature: string;
  pickHiddenDismissed: string;
  pickNobody: string;
  /** «Другие должности ({n})» */
  pickOtherRoles: string;
  search: string;
  /** «разовая — уже есть»: разовую тему второй раз не проводят (DT4). */
  pickNoRepeat: string;
  /** «Подписан другой бланк — провести по своему» (DT3). */
  pickOtherForm: string;
}

/** Что известно о теме у человека — из карты покрытия (сервер). */
export interface PersonTopicState {
  lastOn: string | null;
  nextDueOn: string | null;
  /** Подпись под бланком другой должности (DT3): провести по своему — выбрать можно. */
  otherForm?: boolean;
}

/**
 * Можно ли человека выбрать по этой теме — одно правило для галочки, «Все без
 * подписи» и того, что уходит на сервер: не в незакрытой ведомости и не
 * подписавший уже РАЗОВУЮ тему (сервер откажет тем же правилом, DT4).
 */
export function pickBlocked(
  state: PersonTopicState | undefined,
  open: OpenSeat | undefined,
  annual: boolean,
): "open" | "done" | null {
  if (open) return "open";
  if (!annual && state?.lastOn && !state.otherForm) return "done";
  return null;
}

export interface OpenSeat {
  briefingId: string;
  date: string;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
}

export function PeoplePicker({
  roster,
  roleLabel,
  briefingDate,
  audience,
  annual,
  stateOf,
  openOf,
  selected,
  onChange,
  labels,
}: {
  roster: RosterPerson[];
  roleLabel: (role: JobRole) => string;
  briefingDate: string;
  /** Должности, которым тема положена; `null` — всем (тема без аудитории). */
  audience: JobRole[] | null;
  /** Годовая тема — показываем срок действия, разовая — дату подписи. */
  annual: boolean;
  stateOf: Record<string, PersonTopicState>;
  openOf: Record<string, OpenSeat>;
  selected: string[];
  onChange: (next: string[]) => void;
  labels: PeoplePickerLabels;
}) {
  const { locale } = useI18n();
  const [query, setQuery] = useState("");
  const day = (iso: string) => formatDate(iso, "UTC", locale);

  const eligible = useMemo(() => roster.filter((p) => eligibleFor(p, briefingDate)), [roster, briefingDate]);
  const q = query.trim().toLowerCase();
  const visible = eligible.filter((p) => !q || p.full_name.toLowerCase().includes(q));
  const inAudience = visible.filter((p) => !audience || audience.includes(p.job_role));
  const others = audience ? visible.filter((p) => !audience.includes(p.job_role)) : [];
  const chosen = new Set(selected);

  function toggle(id: string) {
    onChange(chosen.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }

  // Кнопки выбора считают, кого возьмут, и гаснут при нуле (29.09): у фирмы, где
  // все уже подписали, «Все без подписи» молча выбирала ноль человек, а «Снять
  // всё» — снимала ничего, и обе выглядели сломанными.
  const pickable = eligible.filter(
    (p) => (!audience || audience.includes(p.job_role)) && !pickBlocked(stateOf[p.id], openOf[p.id], annual),
  );
  const withoutIds = pickable.filter((p) => !stateOf[p.id]?.lastOn || stateOf[p.id]?.otherForm).map((p) => p.id);
  const allIds = pickable.map((p) => p.id);
  const selectedCount = selected.filter(
    (id) => eligible.some((p) => p.id === id) && !pickBlocked(stateOf[id], openOf[id], annual),
  ).length;

  function chips(p: RosterPerson): string[] {
    const out: string[] = [];
    const starts = startsAfter(p, briefingDate);
    if (starts) out.push(fill(labels.pickStartsOn, { date: day(starts) }));
    if (p.employed_until && p.employed_until >= briefingDate) {
      out.push(fill(labels.pickLeavesOn, { date: day(p.employed_until) }));
    }
    const st = stateOf[p.id];
    if (st?.otherForm) {
      out.push(labels.pickOtherForm);
    } else if (st?.lastOn && !annual) {
      out.push(`${fill(labels.pickSignedOn, { date: day(st.lastOn) })} · ${labels.pickNoRepeat}`);
    } else if (st?.lastOn) {
      out.push(
        annual && st.nextDueOn
          ? `${fill(labels.pickSignedOn, { date: day(st.lastOn) })} · ${fill(labels.pickValidUntil, { date: day(st.nextDueOn) })}`
          : fill(labels.pickSignedOn, { date: day(st.lastOn) }),
      );
    } else {
      out.push(labels.pickNoSignature);
    }
    return out;
  }

  function row(p: RosterPerson) {
    const open = openOf[p.id];
    const blocked = pickBlocked(stateOf[p.id], open, annual);
    const on = chosen.has(p.id);
    return (
      <li key={p.id} className="flex min-h-11 items-start gap-3 py-2">
        <input
          type="checkbox"
          checked={on && !blocked}
          disabled={Boolean(blocked)}
          onChange={() => toggle(p.id)}
          aria-label={p.full_name}
          className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
          id={`pp-${p.id}`}
        />
        <label htmlFor={`pp-${p.id}`} className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{p.full_name}</span>
          <span className="block text-xs text-muted-foreground">
            {roleLabel(p.job_role)} · {chips(p).join(" · ")}
          </span>
          {open && (
            <span className="block text-xs text-warning">
              {fill(labels.pickOpen, { date: day(open.date) })} ·{" "}
              <Link
                prefetch={false}
                href={`/compliance-management/briefings/${open.briefingId}`}
                className="underline"
              >
                {labels.pickOpenLink}
              </Link>
            </span>
          )}
        </label>
      </li>
    );
  }

  if (eligible.length === 0) {
    return (
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">{labels.pickNobody}</p>
        <p className="text-xs text-muted-foreground">{labels.pickHiddenDismissed}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={labels.search}
        className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base"
      />
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            [labels.pickAll, allIds.length, () => onChange(allIds)],
            [labels.pickAllWithout, withoutIds.length, () => onChange(withoutIds)],
            [labels.pickNone, selectedCount, () => onChange([])],
          ] as const
        ).map(([label, n, act]) => (
          <button
            key={label}
            type="button"
            onClick={act}
            disabled={n === 0}
            className="flex min-h-11 flex-col items-center justify-center rounded-xl border border-border px-2 py-1.5 text-center text-sm leading-tight hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>{label}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{n}</span>
          </button>
        ))}
      </div>

      <ul className="divide-y divide-border">
        {inAudience.map(row)}
      </ul>

      {others.length > 0 && (
        <details className="rounded-xl border border-dashed border-border px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground">
            {fill(labels.pickOtherRoles, { n: others.length })}
          </summary>
          <ul className="divide-y divide-border">
            {others.map(row)}
          </ul>
        </details>
      )}

      <p className="text-xs text-muted-foreground">{labels.pickHiddenDismissed}</p>
      <p className="text-sm font-medium tabular-nums">
        {fill(labels.pickSelected, { n: selectedCount })}
      </p>
    </div>
  );
}
