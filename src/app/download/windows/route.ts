// «Скачать для Windows» (кнопка на лендинге, ссылки в письмах): ведёт на свежий
// установщик в последнем релизе kepwise-desktop. Адрес на сайте свой, чтобы
// репозиторий или имя файла можно было сменить, не трогая разосланные ссылки.
import { NextResponse } from "next/server";
import { WINDOWS_DOWNLOAD_URL } from "@/lib/site";

export function GET() {
  const res = NextResponse.redirect(WINDOWS_DOWNLOAD_URL, 302);
  // Не кэшировать: при смене адреса ссылка должна сразу вести на новый.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
