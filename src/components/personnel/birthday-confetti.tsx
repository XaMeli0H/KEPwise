"use client";

// Конфетти при открытии списка сотрудников — один раз за сеанс, пара секунд,
// без сторонних библиотек: тридцать элементов и CSS-анимация.
//
// Уважает «prefers-reduced-motion»: у кого анимации выключены системно, ничего
// не падает и не мигает — праздник остаётся в оформлении карточки.
//
// Состояния нет вовсе: эффект решает, показывать ли, и переключает сам узел —
// это ровно та работа, для которой эффекты и предназначены.
import { useEffect, useRef } from "react";

const PIECES = 30;
const COLORS = ["#f59e0b", "#ec4899", "#3b82f6", "#22c55e", "#a855f7"];

export function BirthdayConfetti({ today }: { today: string }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const key = `kepwise:confetti-shown:${today}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // приватный режим: покажем и на следующем открытии, это не беда
    }
    el.hidden = false;
    const timer = setTimeout(() => {
      el.hidden = true;
    }, 4000);
    return () => clearTimeout(timer);
  }, [today]);

  return (
    <div
      ref={box}
      hidden
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
    >
      {Array.from({ length: PIECES }, (_, i) => (
        <span
          key={i}
          className="absolute top-[-12px] block size-2 rounded-[1px]"
          style={{
            left: `${(i * 97) % 100}%`,
            background: COLORS[i % COLORS.length],
            animation: `kepwise-confetti ${2.4 + (i % 5) * 0.35}s linear ${(i % 7) * 0.18}s forwards`,
          }}
        />
      ))}
      <style>{`
        @keyframes kepwise-confetti {
          0% { transform: translateY(0) rotate(0deg); opacity: 1; }
          100% { transform: translateY(105vh) rotate(540deg); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
