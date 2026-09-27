// Группа «Einarbeitung» — инструктажи при приёме (спек 28.09, § 4.2).
import { BriefingGroupView } from "@/components/briefings/group-view";

export default function EinarbeitungPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <BriefingGroupView group="einarbeitung" searchParams={searchParams} />;
}
