// Группировка заправок по карте: экран сверяют со счётом провайдера строка в
// строку, и ошибка здесь стоит дороже, чем кажется — заправка, попавшая не под
// ту карту, уводит проверку в другую машину и другого человека.
import { describe, it, expect } from "vitest";
import { groupByCard, type CardGroupRow } from "./group-by-card";

const row = (over: Partial<CardGroupRow> = {}): CardGroupRow => ({
  card_number_raw: "482682",
  card_label_raw: "KURIER 2",
  card_id: "c1",
  occurred_at: "2026-08-17T09:01:00Z",
  employee: { full_name: "Ion Popescu" },
  vehicle: { fleet_number: "2", plate_number: "B-KEP 1002" },
  ...over,
});

describe("groupByCard", () => {
  it("собирает строки одной карты в одну группу", () => {
    const groups = groupByCard([
      row({ occurred_at: "2026-08-17T09:01:00Z" }),
      row({ occurred_at: "2026-08-19T13:42:00Z" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].number).toBe("482682");
    expect(groups[0].rows).toHaveLength(2);
  });

  it("внутри карты строки идут по возрастанию даты — как в счёте", () => {
    // Выборка отдаёт новые сверху: так удобно смотреть последние заправки, но
    // сверять со счётом нужно сверху вниз по датам.
    const groups = groupByCard([
      row({ occurred_at: "2026-08-31T17:16:00Z" }),
      row({ occurred_at: "2026-08-17T09:01:00Z" }),
      row({ occurred_at: "2026-08-21T14:33:00Z" }),
    ]);
    expect(groups[0].rows.map((r) => r.occurred_at.slice(8, 10))).toEqual(["17", "21", "31"]);
  });

  it("номер с пробелами — та же карта", () => {
    // В выписках номер печатают по-разному; разъехавшиеся группы выглядели бы
    // как две карты у одного человека.
    const groups = groupByCard([
      row({ card_number_raw: "7008 4412 0001" }),
      row({ card_number_raw: "700844120001" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows).toHaveLength(2);
  });

  it("карта без метки и без связи с реестром остаётся своей группой", () => {
    // Незнакомая карта — самый интересный случай для проверки: по ней заправили,
    // а в реестре её нет. Схлопнуть такие строки в одну кучу значит спрятать их.
    const groups = groupByCard([
      row({ card_number_raw: "482682" }),
      row({ card_number_raw: "999111", card_label_raw: "", card_id: null, employee: null, vehicle: null }),
    ]);
    expect(groups.map((g) => g.number)).toEqual(["482682", "999111"]);
    expect(groups[1].label).toBe("");
    expect(groups[1].cardId).toBeNull();
    expect(groups[1].holder).toBeNull();
  });

  it("метку и держателя берёт из первой строки, где они известны", () => {
    // Часть строк приходит без метки; заголовок карты не должен зависеть от
    // того, какая строка попалась первой.
    const groups = groupByCard([
      row({ card_label_raw: "", card_id: null, employee: null, occurred_at: "2026-08-01T08:00:00Z" }),
      row({ card_label_raw: "KURIER 2", card_id: "c1", occurred_at: "2026-08-02T08:00:00Z" }),
    ]);
    expect(groups[0].label).toBe("KURIER 2");
    expect(groups[0].cardId).toBe("c1");
    expect(groups[0].holder).toBe("Ion Popescu");
  });

  it("карты упорядочены по номеру по-человечески", () => {
    // Строковая сортировка поставила бы «10» перед «9».
    const groups = groupByCard([
      row({ card_number_raw: "10" }),
      row({ card_number_raw: "9" }),
      row({ card_number_raw: "100" }),
    ]);
    expect(groups.map((g) => g.number)).toEqual(["9", "10", "100"]);
  });

  it("пустой список — пустой результат, без выдуманной группы", () => {
    expect(groupByCard([])).toEqual([]);
  });
});
