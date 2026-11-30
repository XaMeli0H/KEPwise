import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KEPwise",
    short_name: "KEPwise",
    description:
      "Fuhrpark, Personal, Werkstatt, Tankkarten und Versicherungen — alles in einer App.",
    // Установленное приложение открывается СРАЗУ в автопарке, а не на лендинге.
    // Раньше здесь стоял «/», и это работало только потому, что лендинг сам
    // уводил вошедших в /fleet; с 10.09 он этого не делает (по ссылке на сайт
    // человек должен видеть сайт). Не вошедшего middleware отправит на /login.
    // id = прежний start_url: установленные приложения остаются теми же, а не «вторым KEPwise».
    // С 30.11 (решение владельца №261) старт — `/start`: он сам ведёт в «Сотрудники»
    // при праве «Персонал», иначе в первый доступный раздел.
    id: "/fleet",
    start_url: "/start",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0f1b35",
    theme_color: "#0f1b35",
    lang: "de",
    // Иконки поставки 13.09 (public/icons). ?v=2 — чтобы установленные
    // приложения перечитали иконку: без смены адреса Chrome и Android держат
    // старую до переустановки.
    icons: [
      { src: "/icons/pwa-192.png?v=2", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/pwa-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/pwa-maskable-192.png?v=2", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/pwa-maskable-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
