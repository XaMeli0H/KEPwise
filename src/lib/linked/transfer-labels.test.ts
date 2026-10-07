import { describe, expect, it } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { translateActionError } from "@/lib/i18n/action-errors";
import { TRANSFER_BLOCKERS } from "./types";
import { blockerErrorCode, fileLabelKey, transferErrorForUser } from "./transfer-labels";

const ru = messagesFor("ru");
const t = (k: string) => ru[k] ?? k;

describe("blockerErrorCode", () => {
  it("код без значения и со значением", () => {
    expect(blockerErrorCode("handed_out")).toBe("lnkBlock_handed_out");
    expect(blockerErrorCode("plate_taken:KW-BL 21")).toBe("lnkBlock_plate_taken:KW-BL 21");
  });

  it("у каждого блокера есть текст во всех языках, а значение встаёт в {n}", () => {
    for (const loc of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const dict = messagesFor(loc);
      for (const code of TRANSFER_BLOCKERS) {
        const raw = ["plate_taken", "vin_taken", "inventory_number_taken"].includes(code) ? `${code}:X 9` : code;
        const text = translateActionError(dict, blockerErrorCode(raw));
        expect(text, `${loc}:${code}`).toBeTruthy();
        if (raw.includes(":")) expect(text, `${loc}:${code}`).toContain("X 9");
        expect(text).not.toContain("{n}");
      }
    }
  });
});

describe("transferErrorForUser", () => {
  it("метку пропавшего файла переводит в название документа или слота", () => {
    expect(transferErrorForUser("lnkErr_source_file_missing:tuv_hu", t)).toBe(`lnkErr_source_file_missing:${ru.vdocTuvHu}`);
    expect(transferErrorForUser("lnkErr_source_file_missing:photo", t)).toBe("lnkErr_source_file_missing:Фото");
    expect(transferErrorForUser("lnkErr_source_file_missing:receipt", t)).toBe("lnkErr_source_file_missing:Чек");
  });

  it("неизвестная метка не показывается сырой", () => {
    expect(transferErrorForUser("lnkErr_source_file_missing:weird_x", t)).toBe(`lnkErr_source_file_missing:${ru.otherDoc}`);
    expect(fileLabelKey("weird_x")).toBeNull();
  });

  it("остальное — как есть; «данные изменились» — своей фразой; пусто — null", () => {
    expect(transferErrorForUser("lnkErr_target_read_only", t)).toBe("lnkErr_target_read_only");
    expect(transferErrorForUser("lnkErr_invalid_argument", t)).toBe("lnkTrChanged");
    expect(transferErrorForUser(null, t)).toBeNull();
  });
});
