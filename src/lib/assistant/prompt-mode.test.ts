// Справочник целиком (505 тыс. знаков) в промпт больше не входит: «prompt is too long» на
// Haiku 4.5 (24.10). Промпт несёт оглавление и два встроенных раздела, остальное — guide_lookup.
import { describe, expect, it } from "vitest";
import { systemPrompt } from "./prompt";
import { APP_GUIDE } from "./app-guide";
import { t } from "@/lib/i18n/messages";

const base = { locale: "ru", orgName: "Firma Test GmbH", userName: "Ion Test", today: "2026-10-24", dataCatalog: "КАТАЛОГ-ВИТРИН-МАРКЕР", toolNames: ["guide_lookup", "run_query"] };

describe("systemPrompt: два режима", () => {
  const full = systemPrompt({ ...base, mode: "full" });
  const guide = systemPrompt({ ...base, mode: "guide" });
  const rest = APP_GUIDE.slice(APP_GUIDE.indexOf("ОСТАЛЬНЫЕ РАЗДЕЛЫ") + 20, APP_GUIDE.indexOf("ОСТАЛЬНЫЕ РАЗДЕЛЫ") + 2_020);
  it("справочник целиком в промпт не входит", () => {
    expect(full).not.toContain(rest);
    expect(guide).not.toContain(rest);
  });
  it("оба режима несут оглавление, инструкцию поиска и раздел о данных; «ЧТО УМЕЮ Я САМ» — только полный", () => {
    for (const p of [full, guide]) {
      expect(p).toContain("guide_lookup");
      expect(p).toContain("/fuel/audit");
      expect(p).toContain("Steuer-ID"); // из «АССИСТЕНТ И ДАННЫЕ ФИРМЫ»
      expect(p).toContain("не нашёл в справочнике");
    }
    expect(full).toContain("ЧТО УМЕЮ Я САМ");
    expect(guide).not.toContain("ЧТО УМЕЮ Я САМ"); // раздел обещает запись и данные — в режиме без данных его нет
  });
  it("полный режим знает фирму, человека и витрины", () => {
    expect(full).toContain("Firma Test GmbH");
    expect(full).toContain("Ion Test");
    expect(full).toContain("КАТАЛОГ-ВИТРИН-МАРКЕР");
  });
  it("режим без данных не знает фирму, человека, витрины и запись", () => {
    expect(guide).not.toContain("Firma Test GmbH");
    expect(guide).not.toContain("Ion Test");
    expect(guide).not.toContain("КАТАЛОГ-ВИТРИН-МАРКЕР");
    expect(guide).not.toContain("propose_");
    expect(guide).not.toContain("run_query");
    expect(guide).toContain("Включить полный режим");
    expect(guide).toContain("KI-Funktionen");
  });
  it("в режиме без данных раздел о данных заранее помечен как описание полного режима", () => {
    const note = guide.indexOf("ниже описывает ПОЛНЫЙ режим");
    const heading = guide.indexOf("═══ АССИСТЕНТ И ДАННЫЕ ФИРМЫ");
    expect(note).toBeGreaterThan(-1);
    expect(heading).toBeGreaterThan(note);
    expect(full).not.toContain("ниже описывает ПОЛНЫЙ режим");
  });
  it("полный режим держит правила EU AI Act и запрет достраивать по аналогии", () => {
    expect(full).toContain("EU AI Act");
    expect(full).toContain("НИКОГДА не достраивай");
  });
  it("режим без данных: история — только вопросы, ответ на последний", () => {
    expect(guide).toContain("В истории — только вопросы человека без твоих ответов");
    expect(guide).toContain("отвечай на последний, предыдущие — лишь контекст");
    expect(full).not.toContain("В истории — только вопросы человека");
  });
  it("вопросы о режиме — по блоку режима, без поиска", () => {
    expect(guide).toContain("Вопросы о режиме, согласии и о том, что ты видишь и умеешь сейчас, — отвечай по этому блоку, без поиска по справочнику");
  });
  it("кнопка полного режима названа так, как её видит человек на своём языке", () => {
    const de = systemPrompt({ ...base, locale: "de", mode: "guide" });
    expect(de).toContain(`«${t("de", "assistGuideModeEnable")}»`);
    expect(guide).toContain(`«${t("ru", "assistGuideModeEnable")}»`);
  });
  it("найденное, но не отвечающее на вопрос — считается ненайденным", () => {
    for (const p of [full, guide]) {
      expect(p).toContain("Нашлось, но куски не отвечают на вопрос — считай, что не нашёл");
    }
  });
});
