// Прежний адрес иконки (манифест до 13.09 и кэш service worker). Отдаём новую
// иконку поставки редиректом, чтобы уже установленные приложения обновили значок.
import { NextResponse } from "next/server";

export function GET(request: Request) {
  return NextResponse.redirect(new URL("/icons/pwa-maskable-512.png?v=2", request.url), 308);
}
