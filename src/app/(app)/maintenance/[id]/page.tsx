import { redirect } from "next/navigation";

// Карточка ремонта теперь в Веркштате.
export default async function RepairRedirect({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  const { id } = await params;
  redirect(`/workshop/repairs/${encodeURIComponent(id)}`);
}
