// Группа «Jährliche Unterweisung» — ежегодные инструктажи (спек 28.09, § 4.3).
import { BriefingGroupView } from "@/components/briefings/group-view";

export default function JaehrlichPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <BriefingGroupView group="jaehrlich" searchParams={searchParams} />;
}
