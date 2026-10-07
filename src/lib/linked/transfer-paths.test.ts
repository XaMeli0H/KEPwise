import { describe, expect, it } from "vitest";
import {
  inventoryTransferFolder,
  isTransferCopyName,
  isTransferFolder,
  transferCopyName,
  transferCopyPath,
  vehicleTransferFolder,
} from "./transfer-paths";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const REC = "bbbbbbbb-0000-4000-8000-000000000002";
const KEY = "cccccccc-0000-4000-8000-000000000003";

describe("пути копий передачи", () => {
  it("папки — как у документов машины и файлов вещи", () => {
    expect(vehicleTransferFolder(ORG, REC)).toBe(`${ORG}/${REC}/`);
    expect(inventoryTransferFolder(ORG, REC)).toBe(`${ORG}/inventory/${REC}/`);
    expect(isTransferFolder(vehicleTransferFolder(ORG, REC))).toBe(true);
    expect(isTransferFolder(inventoryTransferFolder(ORG, REC))).toBe(true);
    expect(isTransferFolder(`${ORG}/sick-notes/${REC}/`)).toBe(false);
    expect(isTransferFolder(`${ORG}/${REC}`)).toBe(false);
  });

  it("имя копии: метка с ключом и хвост имени оригинала, одним сегментом", () => {
    const name = transferCopyName(`${ORG}/old/1700-abcd1234-hu.pdf`, KEY);
    expect(name).toBe(`transfer-${KEY}-1700-abcd1234-hu.pdf`);
    expect(isTransferCopyName(name)).toBe(true);
    expect(transferCopyPath(`${ORG}/old/x.pdf`, `${ORG}/${REC}/`, KEY)).toBe(`${ORG}/${REC}/transfer-${KEY}-x.pdf`);
  });

  it("длинное имя оригинала режется с начала, расширение остаётся", () => {
    const name = transferCopyName(`${ORG}/old/${"a".repeat(400)}.pdf`, KEY);
    expect(name.length).toBeLessThanOrEqual(`transfer-${KEY}-`.length + 160);
    expect(name.endsWith(".pdf")).toBe(true);
  });

  it("«..» в имени оригинала сводится к точке — функции базы отвергают путь с «..»", () => {
    expect(transferCopyName(`${ORG}/old/a..b...pdf`, KEY)).toBe(`transfer-${KEY}-a.b.pdf`);
  });

  it("загрузки браузера меткой не считаются", () => {
    expect(isTransferCopyName("1700000000000-abcd1234-transfer-x.pdf")).toBe(false);
    expect(isTransferCopyName("transfer-x.pdf")).toBe(false);
    expect(isTransferCopyName(`transfer-${KEY}-`)).toBe(false);
  });
});
