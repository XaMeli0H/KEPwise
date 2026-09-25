// GET /api/reminders/badge — число на колокольчике.
//
// До 25.09 цифру считала оболочка: движок напоминаний (~40 запросов к базе)
// сидел в `(app)/layout.tsx` и работал при КАЖДОЙ полной загрузке и при КАЖДОМ
// сохранении — после server action Next перерисовывает страницу вместе с
// оболочкой. Замер на локальной прод-сборке: сохранить карточку сотрудника = 72
// запроса к базе, из них больше половины — ради цифры на значке. Десять человек,
// которые что-то сохраняют, упирали маленькую базу именно в это.
//
// Теперь значок (`reminder-badge.tsx`) спрашивает сам и не чаще раза в минуту,
// и только пока человек что-то делает. Считает тот же движок под сессией
// человека: права и RLS те же, что были в оболочке.
import { getSessionContext } from "@/lib/auth/session";
import { routedReminders } from "@/lib/reminders/personal";
import { badgeCount } from "@/lib/reminders/query";

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const session = await getSessionContext();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401, headers: PRIVATE });
  if (!session.organization) return Response.json({ count: 0 }, { headers: PRIVATE });
  try {
    const { reminders } = await routedReminders(session);
    return Response.json({ count: badgeCount(reminders) }, { headers: PRIVATE });
  } catch (e) {
    // Fail-soft, как и прежде: значок не критичен. Клиент оставит прежнюю цифру.
    console.error("[reminders/badge] failed:", e);
    return Response.json({ count: null }, { headers: PRIVATE });
  }
}
