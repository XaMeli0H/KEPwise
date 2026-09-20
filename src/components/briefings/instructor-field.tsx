"use client";

// Поле «кто проводит» — имя с подсказками из сотрудников.
//
// Почему не общий Combobox: тот отдаёт наружу ИДЕНТИФИКАТОР выбранной сущности
// и очищает значение, как только человек печатает своё. Здесь нужно ровно
// обратное — наружу всегда уходит СТРОКА:
//   • имя печатается в Nachweis и не должно меняться задним числом, если
//     сотрудника потом переименуют или уволят;
//   • инструктаж нередко проводит внешний человек (Fachkraft für
//     Arbeitssicherheit, тренер), которого в списке сотрудников нет, и закрыть
//     ввод одним списком значило бы, что такой инструктаж некуда записать.
//
// Поэтому подсказки — помощь, а не ограничение: список фильтруется по тому, что
// набрали, клик подставляет имя, но вписать можно что угодно.
import { useEffect, useRef, useState } from "react";

export function InstructorField({
  value,
  onChange,
  names,
  placeholder,
  nothingFound,
}: {
  value: string;
  onChange: (value: string) => void;
  /** ФИО сотрудников организации — только подсказки. */
  names: string[];
  placeholder?: string;
  /** Текст, когда совпадений нет: молчаливый пустой список выглядит поломкой. */
  nothingFound: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const q = value.trim().toLowerCase();
  // Точное совпадение подсказывать нечего: человек уже выбрал.
  const matches = names
    .filter((n) => n.toLowerCase() !== q && (!q || n.toLowerCase().includes(q)))
    .slice(0, 20);

  return (
    <div ref={boxRef} className="relative isolate">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      {/* Список висит НАД содержимым, а не раздвигает его: в потоке он выдавливал
          вниз соседнее поле «Темы» и его подпись пряталась под подсказками.
          `isolate` на обёртке — чтобы слой считался от неё, иначе карточка формы
          со своим фоном перекрывала выпадающий список. */}
      {open && names.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{nothingFound}</p>
          ) : (
            matches.map((name) => (
              <button
                type="button"
                key={name}
                onClick={() => {
                  onChange(name);
                  setOpen(false);
                }}
                className="block w-full border-b border-border px-3 py-2.5 text-left text-sm last:border-0 hover:bg-background"
              >
                {name}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
