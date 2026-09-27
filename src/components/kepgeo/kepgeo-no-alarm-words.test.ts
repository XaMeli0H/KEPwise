// Решение владельца 28.09: клиент НИКОГДА не видит у машин KEPgeo «нет связи»,
// «offline», «keine Verbindung». FMC150 на стоянке без зажигания по замыслу
// не шлёт записей (экономия трафика SIM), Traccar через ~10 минут зовёт его
// offline — хотя трекер исправен и команды до него доходят. Слово пугало
// клиентов на каждой честной стоянке. Теперь: «стоит с …» или серое «нет
// свежих данных с …».
//
// Сторож держит это во всех шести языках: новый ключ карты с таким словом
// уронит тест, а не доедет до клиента.
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";

const ALARM_WORDS: RegExp[] = [
  /offline/i,
  /off-line/i,
  // ru
  /офлайн/i,
  /нет связи/i,
  /без связи/i,
  /не на связи/i,
  /потерял\S* связь/i,
  /пропал\S* со связи/i,
  // de
  /keine Verbindung/i,
  /Verbindung verloren/i,
  /kein Signal/i,
  // en
  /no signal/i,
  /no connection/i,
  /lost (the )?connection/i,
  // ro
  /fără conexiune/i,
  /fără semnal/i,
  /fără legătură/i,
  // tr
  /çevrimdışı/i,
  /bağlantı yok/i,
  /bağlantı kesil/i,
  /sinyal yok/i,
  // pl
  /brak połączenia/i,
  /brak łączności/i,
  /brak sygnału/i,
];

/**
 * Что не про машину клиента:
 *  - `kgHost*` — хост-кабинет провайдера (/platform/kepgeo): там сырой статус
 *    Traccar нужен владельцу для диагностики, а «нет связи с KEPgeo» — про
 *    сервер Telematic, не про трекер;
 *  - `kgShareNone` — в турецком «bağlantı» значит «ссылка» («активных ссылок нет»).
 */
function isVehicleFacing(key: string): boolean {
  return key.startsWith("kg") && !key.startsWith("kgHost") && key !== "kgShareNone";
}

describe("KEPgeo: у машин нет слов «нет связи» / «offline»", () => {
  it.each(LOCALES)("%s: ни один текст карты не пугает связью", (loc) => {
    const bad = Object.entries(messages[loc])
      .filter(([k]) => isVehicleFacing(k))
      .filter(([, v]) => ALARM_WORDS.some((re) => re.test(v)))
      .map(([k, v]) => `${k}: ${v}`);
    expect(bad, "Решение владельца 28.09: трекер на стоянке молчит по замыслу — пишем «стоит» или «нет свежих данных», не «нет связи»/«offline»").toEqual([]);
  });

  it("сторож ловит сам себя: прежние формулировки были бы пойманы", () => {
    for (const old of ["нет связи с 14:37", "Tracker offline", "keine Verbindung", "Brak łączności", "bağlantı yok"]) {
      expect(ALARM_WORDS.some((re) => re.test(old)), old).toBe(true);
    }
  });
});
