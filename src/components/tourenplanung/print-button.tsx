"use client";

// Печать листа без оболочки приложения: копия таблицы уходит в новое окно с
// минимальными стилями и вызывает print(). Так на бумаге нет шапки, вкладок и
// тёмной темы, а сама таблица — как на экране.
export function PrintButton({ targetId, title, label }: { targetId: string; title: string; label: string }) {
  const print = () => {
    const el = document.getElementById(targetId);
    if (!el) return;
    const w = window.open("", "_blank", "width=1000,height=800");
    if (!w) return;
    // Без document.write: заголовок — текстом, стили — узлом, тело — уже
    // отрисованной React разметкой (имена в ней экранированы).
    w.document.title = title;
    const style = w.document.createElement("style");
    style.textContent = `
  body{font-family:"Times New Roman",serif;font-size:12px;color:#000;margin:16px}
  table{border-collapse:collapse;width:100%} th,td{border:1px solid #000;padding:3px 6px;text-align:center}
  th{font-weight:700} .bg-\\[\\#e53935\\]{background:#e53935;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .line-through{text-decoration:line-through} .block{display:block} .grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-top:12px}
  .font-bold{font-weight:700} .text-\\[9px\\]{font-size:9px} .mb-2{margin-bottom:8px} .mt-3{margin-top:12px} p{margin:0}
  @page{size:A4 landscape;margin:12mm}`;
    w.document.head.appendChild(style);
    w.document.body.innerHTML = el.innerHTML;
    w.focus();
    setTimeout(() => w.print(), 200);
  };
  return (
    <button type="button" onClick={print} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">
      🖨 {label}
    </button>
  );
}
