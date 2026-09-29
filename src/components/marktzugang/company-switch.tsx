"use client";

// Push или письмо напоминания другой фирмы (этап 6): `/marktzugang?company=B`,
// а открыта фирма A — плашка «Напоминание для фирмы B» с переходом, а не молча
// трекеры A (как у чата, Р6).
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { switchCompany } from "@/lib/actions/depots";
import { useI18n } from "@/lib/i18n/context";

export function MaCompanySwitch({ companyId, name }: { companyId: string; name: string }) {
  const { tf } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/40 bg-accent/10 p-3 text-sm">
      <span>{tf("maCompanySwitchTitle", { name })}</span>
      <Button
        type="button"
        variant="secondary"
        loading={pending}
        onClick={() =>
          start(async () => {
            await switchCompany(companyId, "/marktzugang");
            router.replace("/marktzugang");
            router.refresh();
          })
        }
      >
        {tf("maCompanySwitchAction", { name })}
      </Button>
    </div>
  );
}
