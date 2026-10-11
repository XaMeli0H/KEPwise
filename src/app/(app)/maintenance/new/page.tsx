import { redirect } from "next/navigation";

// «Новый ремонт» теперь открывается формой в списке ремонтов Веркштата.
export default async function NewRepairRedirect({
  searchParams,
}: {
  searchParams: Promise<{ vehicle?: string | string[] }>;
}): Promise<never> {
  const { vehicle } = await searchParams;
  const id = Array.isArray(vehicle) ? vehicle[0] : vehicle;
  redirect(id ? `/workshop/repairs?new=1&vehicle=${encodeURIComponent(id)}` : "/workshop/repairs?new=1");
}
