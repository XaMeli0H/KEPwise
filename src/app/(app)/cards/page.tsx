import { redirect } from "next/navigation";

// Хаб «Tankkarten» упразднён (спек аудита по месяцам, § 4.1): раздел «Топливо» — четыре
// вкладки, первая — «Аудит». Старые закладки и ссылки на /cards ведут туда же; права
// проверяет сама страница вкладки.
export default function CardsPage() {
  redirect("/fuel/audit");
}
