// Экран счёта (спек 6.3, п. 2): только для людей с правкой «Инвентаря» и только
// пока пересчёт открыт. Данные читаются с `forCounter: true` — при слепом счёте
// «должно быть» вещей по количеству не попадает даже в данные страницы.
// Построение данных общее с действием обновления экрана (count-screen-data.ts).
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { canEditInventory } from "@/lib/inventory/org";
import { homePath } from "@/lib/auth/home";
import { loadCountScreenData } from "@/lib/inventory/count-screen-data";
import { CountScreen } from "@/components/inventory/count-screen";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryCountScreenPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ place?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(id)) notFound();
  // Считают только люди с правкой (решение владельца 8; и в «Все локации» — инвентарь
  // общий); подписка «только чтение» — тоже сюда: обзор покажет плашку, а не кнопки.
  // Какие строки человек считает (свои места или все), решает база — экран лишь их показывает.
  if (!canEditInventory(session)) redirect(`/inventory/counts/${id}`);

  const data = await loadCountScreenData(session as OrgSessionContext, id);
  if (!data) notFound();
  if (data.status !== "counting" && data.status !== "review") redirect(`/inventory/counts/${id}`);
  // Ни одного своего места в пересчёте — считать нечего (обзор скажет, чьи места идут).
  if (data.role !== "leader" && data.scopePlaceIds !== null && data.scopePlaceIds.length === 0) {
    redirect(`/inventory/counts/${id}`);
  }

  const initialPlace = sp.place && UUID_RE.test(sp.place) ? sp.place : null;

  return <CountScreen initial={data} initialPlaceId={initialPlace} userId={session.userId} />;
}
