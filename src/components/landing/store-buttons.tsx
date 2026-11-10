import { APP_STORE_URL } from "@/lib/site";

// Кнопки «App Store» и «Windows» лендинга: в стиле страницы — значок и две строки, как на
// современных сайтах, а не чужеродный бейдж магазина. Стоят на первом экране (тёмный фон) и
// в секции устройств (светлый фон) — отсюда `tone`; подписи общие (`hero.*` словаря).
//   • App Store (решение владельца 24.10) — ведёт на страницу приложения;
//   • Windows (09.11) — на /download/windows, он отдаёт свежий установщик.
export function StoreButtons({
  labels,
  tone = "dark",
}: {
  labels: { appStoreTop: string; appStore: string; windowsTop: string; windows: string };
  tone?: "dark" | "light";
}) {
  const button =
    tone === "dark"
      ? "border-white/25 bg-white/5 text-white hover:bg-white/10"
      : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50";
  const top = tone === "dark" ? "text-slate-300" : "text-slate-500";
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <a
        href={APP_STORE_URL}
        target="_blank"
        rel="noopener"
        aria-label={labels.appStore}
        className={`inline-flex h-[52px] items-center gap-2 rounded-full border pl-4 pr-5 ${button}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-6 shrink-0 fill-current">
          <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
        </svg>
        <span className="flex flex-col leading-none">
          <span className={`text-[11px] font-medium ${top}`}>{labels.appStoreTop}</span>
          <span className="mt-0.5 text-lg font-semibold tracking-tight">App Store</span>
        </span>
      </a>
      <a
        href="/download/windows"
        aria-label={labels.windows}
        className={`inline-flex h-[52px] items-center gap-2 rounded-full border pl-4 pr-5 ${button}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-6 shrink-0 fill-current">
          <path d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z" />
        </svg>
        <span className="flex flex-col leading-none">
          <span className={`text-[11px] font-medium ${top}`}>{labels.windowsTop}</span>
          <span className="mt-0.5 text-lg font-semibold tracking-tight">Windows</span>
        </span>
      </a>
    </div>
  );
}
