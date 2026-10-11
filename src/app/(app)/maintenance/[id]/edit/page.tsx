import { redirect } from "next/navigation";

// Отдельной страницы правки больше нет: ремонт правят в его карточке.
export default async function EditRepairRedirect({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  const { id } = await params;
  redirect(`/workshop/repairs/${encodeURIComponent(id)}`);
}
