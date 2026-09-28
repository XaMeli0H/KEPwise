"use client";

// Führungszeugnis Belegart O по каждому GF: сам документ идёт из Bundesamt für
// Justiz прямо в BNetzA, приложение хранит только дату заказа (Р7).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { saveMaDirector } from "@/lib/actions/marktzugang";

export function MaDirectorFz({
  director,
  canEdit,
}: {
  director: { id: string; full_name: string; since: string | null; until: string | null; fz_ordered_on: string | null };
  canEdit: boolean;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [date, setDate] = useState(director.fz_ordered_on ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = date !== (director.fz_ordered_on ?? "");

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{director.full_name}</p>
        <p className={`text-xs ${director.fz_ordered_on ? "text-success" : "text-muted-foreground"}`}>
          {director.fz_ordered_on
            ? `${t("maFzOrdered")}: ${formatDate(director.fz_ordered_on, null, locale)}`
            : t("maFzNotOrdered")}
        </p>
      </div>
      {canEdit && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start(async () => {
              try {
                await saveMaDirector({ ...director, fz_ordered_on: date || null });
                router.refresh();
              } catch (err) {
                setError(tError(errorCode(err) ?? "error"));
              }
            });
          }}
        >
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label={t("maFzOrdered")}
            className="w-40"
          />
          <Button type="submit" variant="secondary" disabled={!dirty} loading={pending}>
            {t("save")}
          </Button>
        </form>
      )}
      {error && <p className="w-full text-xs text-danger">{error}</p>}
    </div>
  );
}
