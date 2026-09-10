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
    start_url: "/fleet",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f8fafc",
    theme_color: "#0f172a",
    lang: "de",
    icons: [
      { src: "/icon-192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icon-maskable",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
