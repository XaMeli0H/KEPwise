"use client";

import { useState } from "react";
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import { PhotoImg } from "@/components/ui/photo-img";
import { useI18n } from "@/lib/i18n/context";

/** Строка человека — всё посчитано на сервере, здесь только поиск и вид. */
export type TeamPersonRow = {
  userId: string;
  name: string;
  email: string | null;
  isOwner: boolean;
  /** Фото из карточки сотрудника (27.10); нет карточки или фото — круг с инициалами. */
  photoHref: string | null;
  /** Готовая подпись под именем: роль/доступ · отвечает: … */
  subline: string;
  chips: { label: string; tone: "accent" | "warn" | "danger" }[];
  /** Приглашение не принято — круг приглушён. */
  muted: boolean;
};

const TONE: Record<TeamPersonRow["chips"][number]["tone"], string> = {
  accent: "bg-accent/15 text-accent",
  warn: "bg-warning/15 text-warning",
  danger: "bg-danger/15 text-danger",
};

/**
 * Вкладка «Люди» (вариант 1): поиск по имени и почте, строка с цветным
 * аватаром, ролью и направлениями, метки справа. Нажатие ведёт во вкладку
 * «Права» этого человека — там всё, что с ним можно сделать.
 */
export function TeamPeopleList({ rows, hint }: { rows: TeamPersonRow[]; hint: string }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? rows.filter((r) => r.name.toLowerCase().includes(needle) || (r.email ?? "").toLowerCase().includes(needle))
    : rows;

  return (
    <div className="space-y-2">
      <label className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 text-sm text-muted-foreground">
        <AppIcon name="search" className="size-4 shrink-0" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("teamSearch")}
          aria-label={t("teamSearch")}
          className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none"
        />
      </label>
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">{t("teamNotFound")}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((r) => (
            <li key={r.userId}>
              <Link
                href={`/settings/team/rights?user=${r.userId}`}
                prefetch={false}
                className={`flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-sm hover:bg-muted/40 ${
                  r.muted ? "border-dashed border-border" : "border-border"
                }`}
              >
                {r.photoHref ? (
                  <PhotoImg
                    src={r.photoHref}
                    alt={r.name}
                    className={`size-10 shrink-0 rounded-full object-cover ${r.muted ? "opacity-50" : ""}`}
                    brokenView={<InitialsAvatar name={r.name} seed={r.userId} size={40} muted={r.muted} />}
                  />
                ) : (
                  <InitialsAvatar name={r.name} seed={r.userId} size={40} muted={r.muted} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">
                    {r.name}
                    {r.isOwner && <span className="ml-1 text-warning">★</span>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{r.subline}</span>
                </span>
                {r.chips.length > 0 && (
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    {r.chips.map((c) => (
                      <span key={c.label} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[c.tone]}`}>
                        {c.label}
                      </span>
                    ))}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-center text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
