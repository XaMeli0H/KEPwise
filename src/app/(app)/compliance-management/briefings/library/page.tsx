// Библиотека материалов ушла в группы (спек 28.09, § 4.1): «Скачать» на нужном
// языке теперь стоит у каждой темы в Einarbeitung и Jährliche Unterweisung.
// Маршрут остаётся редиректом: на /library ведут закладки, прошлые заметки
// «Что нового» и ответы ассистента — ссылка не должна ломаться (находка F15).
import { redirect } from "next/navigation";

export default function BriefingLibraryPage() {
  redirect("/compliance-management/briefings/einarbeitung");
}
