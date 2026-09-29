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
//
// Список — В ПОТОКЕ формы, прямо под полем (29.09). Висящий поверх он
// обрезался краем карточки (нижних имён не было видно никогда) и просвечивал
// поверх поля «Темы». Теперь он раздвигает форму, пока открыт, прокручивается
// сам и закрывается выбором, Escape или кликом мимо.
import { useEffect, useId, useRef, useState } from "react";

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
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const q = value.trim().toLowerCase();
  // Точное совпадение подсказывать нечего: человек уже выбрал. Имена без букв
  // («1 1» — черновая карточка) в подсказки не идут: в Nachweis их не впишут.
  const matches = names
    .filter((n) => /\p{L}/u.test(n))
    .filter((n) => n.toLowerCase() !== q && (!q || n.toLowerCase().includes(q)));

  useEffect(() => {
    if (active < 0) return;
    listRef.current?.querySelectorAll("button")[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div ref={boxRef}>
      <input
        value={value}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && open && active >= 0 && matches[active]) {
            e.preventDefault();
            pick(matches[active]);
          }
        }}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
      />
      {open && names.length > 0 && (
        <div
          id={listId}
          ref={listRef}
          role="listbox"
          className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-border bg-background p-1"
        >
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{nothingFound}</p>
          ) : (
            matches.map((name, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                key={name}
                // mousedown, а не click: иначе поле теряет фокус раньше выбора.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(name)}
                className={`block w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted ${i === active ? "bg-muted" : ""}`}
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
