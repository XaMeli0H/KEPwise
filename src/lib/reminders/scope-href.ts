// Ссылка строки «Уведомлений» в общем режиме «Все локации» (08.10, IS3/I3).
//
// Лента на /reminders посчитана по скрытой активной локации — страница так и
// пишет: «По локации X». Значит, депо каждой строки известно: это активная
// локация. Ссылка на карточку записи (`/fleet/<id>`) в общем режиме уходила в
// proxy и оттуда на «Выбери локацию» со всеми депо — выбрал не то, «не найдено».
// Теперь: адрес, открытый в общем режиме (`/settings/profile#security`, `/employees`), —
// как есть; остальное — вход в активную локацию через `/locations/open`
// (рисуется обычной `<a>`, см. сторож locations-open-links). Обычный режим — как есть.

import { allScopePathAllowed, locationsOpenHref } from "@/lib/auth/scope";

export function reminderScopeHref(href: string, allMode: boolean, orgId: string): string {
  if (!allMode) return href;
  if (allScopePathAllowed(href.split(/[?#]/)[0])) return href;
  return locationsOpenHref(orgId, href);
}
