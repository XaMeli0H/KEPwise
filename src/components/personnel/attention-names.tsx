// Имена в блоке «Внимание» страницы «Сотрудники» (телефон): до четырёх ссылок
// через запятую и «+N». «Все локации» (07.10): ссылка — вход в депо человека
// обычной `<a>` (DashLink), а после имени — плашка депо (`location`):
// однофамильцы бывают в каждом. В обычном режиме `location` нет — разметка прежняя.
import { DashLink } from "@/components/dashboard/dash-link";
import { locationsOpenHref } from "@/lib/auth/scope";
import type { RosterPerson } from "@/lib/personnel/roster-view";

export function AttentionNames({ list, all, max = 4 }: { list: RosterPerson[]; all: boolean; max?: number }) {
  const shown = list.slice(0, max);
  return (
    <>
      {shown.map((e, i) => (
        <span key={e.id}>
          <DashLink
            href={all ? locationsOpenHref(e.orgId, `/employees/${e.id}`) : `/employees/${e.id}`}
            className="underline-offset-2 hover:underline"
          >
            {e.full_name}
          </DashLink>
          {e.location && (
            <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground/80">
              {e.location}
            </span>
          )}
          {i < shown.length - 1 ? ", " : ""}
        </span>
      ))}
      {list.length > max ? ` +${list.length - max}` : ""}
    </>
  );
}
