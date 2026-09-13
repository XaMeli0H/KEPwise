// Сторож приватности журнала активности (спек: «что в события не попадает
// никогда»). Список сотрудников с фамилиями, кнопка с номером карты, свёрнутый
// раздел больничных и заполненный IBAN — ни фамилия, ни номер, ни значение поля
// не должны попасть ни в одно имя события. Обычная кнопка при этом остаётся.
import { describe, expect, it } from "vitest";
import { clickName, nameFor, type NameInput } from "./names";

const IVANOV = "8d9e2f10-4b6c-4a1d-9e3f-0a1b2c3d4e5f";
const LANGE = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";
const IBAN = "DE07 3704 0044 0532 0130 00";
const FORBIDDEN = ["Иванов", "Petra", "Lange", "482941", "DE07", "3704", "0044"];

const elements: NameInput[] = [
  { tag: "a", href: `/employees/${IVANOV}`, text: "Иванов Иван" },
  { tag: "a", href: `/employees/${LANGE}`, text: "Petra Lange" },
  { tag: "a", href: `/employees/${LANGE}?tab=documents`, ariaLabel: "Petra Lange — документы", text: "Документы" },
  { tag: "button", text: "Карта 482941: заблокировать" },
  { tag: "button", ariaLabel: "Карта 482941: заблокировать", text: "Заблокировать" },
  { tag: "summary", text: "Krankmeldungen (3)" },
  { tag: "input", text: IBAN },
  { tag: "button", text: "Добавить сотрудника" },
];

describe("сторож приватности: имена событий без персональных данных", () => {
  it("плоский список: ни фамилия, ни IBAN, ни номер карты не уходят", () => {
    const names = elements.map(nameFor);
    const leaked = names.filter((n) => n && FORBIDDEN.some((w) => n.includes(w)));
    expect(leaked).toEqual([]);
    expect(names.filter(Boolean)).toEqual([
      "link:/employees/[id]",
      "link:/employees/[id]",
      "link:/employees/[id]",
      "Krankmeldungen (3)",
      "Добавить сотрудника",
    ]);
  });

  it("живой DOM: клик по фамилии, по кнопке с номером и по полю формы", () => {
    document.body.innerHTML = `
      <table><tbody>
        <tr><td><a href="/employees/${IVANOV}"><strong>Иванов</strong> Иван</a></td>
            <td><button>Карта <b>482941</b>: заблокировать</button></td></tr>
        <tr><td><a href="/employees/${LANGE}">Petra Lange</a></td></tr>
      </tbody></table>
      <details><summary>Krankmeldungen <span>(3)</span></summary></details>
      <form>
        <label>IBAN <input name="iban" value="${IBAN}"></label>
        <input type="text" name="note" value="Иванов болеет">
        <button type="submit">Добавить сотрудника</button>
      </form>
      <div data-track="cards:issue"><span>Выдать карту 482941 Иванову</span></div>
      <a href="/fleet/new"><button>＋ Fahrzeug hinzufügen</button></a>`;
    const names = [...document.body.querySelectorAll("*")].map(clickName);
    const leaked = names.filter((n) => n && FORBIDDEN.some((w) => n.includes(w)));
    expect(leaked).toEqual([]);
    expect(new Set(names.filter(Boolean))).toEqual(
      // Кнопка внутри ссылки — переход: в журнал идёт путь, не текст кнопки.
      new Set(["link:/employees/[id]", "Krankmeldungen (3)", "Добавить сотрудника", "cards:issue", "link:/fleet/new"]),
    );
    // Поле формы само по себе — не цель клика: значение никуда не уходит.
    expect(clickName(document.querySelector('input[name="iban"]')!)).toBeNull();
    document.body.innerHTML = "";
  });
});
