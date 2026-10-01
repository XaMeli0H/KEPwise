// Общие тест-строки разбора адреса одной строкой. Единственный источник правды
// для обоих двойников: TS `splitAddressLine` (./address.ts) и SQL
// `public.split_address_line` (миграция 215). Расхождение = один и тот же адрес
// разобран по-разному при переносе старых данных и при импорте файла.
// Добавил строку — прогони её и через SQL (`select * from public.split_address_line(...)`).

export const ADDRESS_CASES: { input: string; street: string; postalCode: string; city: string }[] = [
  // Строки спека.
  { input: "Oststr. 18, 07548 Gera", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "Oststr. 18 07548 Gera", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "50667 Köln, Hauptstr. 5", street: "50667 Köln, Hauptstr. 5", postalCode: "", city: "" },
  { input: "Str. 10, 300001 Timișoara", street: "Str. 10, 300001 Timișoara", postalCode: "", city: "" },
  { input: "Hauptstr. 5, D-50667 Köln", street: "Hauptstr. 5", postalCode: "50667", city: "Köln" },
  { input: "Oststr. 18\n07548 Gera", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "00-950 Warszawa", street: "00-950 Warszawa", postalCode: "", city: "" },
  // Дополнительно: пробелы по краям, CRLF, пусто, цифра в Ort.
  { input: "  Oststr. 18,  07548 Gera  ", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "Oststr. 18,\r\n07548 Gera", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "", street: "", postalCode: "", city: "" },
  { input: "Hauptstr. 5, 50667 Köln 2", street: "Hauptstr. 5, 50667 Köln 2", postalCode: "", city: "" },
  // Неразрывные пробелы (U+00A0, U+202F) — из Word/Excel; считаются обычными.
  { input: "Oststr.\u00a018,\u00a007548\u00a0Gera", street: "Oststr. 18", postalCode: "07548", city: "Gera" },
  { input: "Hauptstr. 5\u202fD-50667\u202fKöln", street: "Hauptstr. 5", postalCode: "50667", city: "Köln" },
  // Жадность: побеждает последняя пятёрка цифр.
  { input: "Am Park 12345, 07548 Gera", street: "Am Park 12345", postalCode: "07548", city: "Gera" },
];
