// Граница служебного ключа для файлов вещи: новые фото и чек лежат в
// documents/<головная>/inventory/<вещь>/<имя> (241). Файлы до 240 остались под
// префиксом своей локации — поэтому чтение сверяется со списком организаций
// компании, а новая загрузка — только с папкой под головной.
import { describe, expect, it } from "vitest";
import { inventoryItemFolder, isCompanyInventoryPath, isItemUploadPath, replacedFilesToRemove } from "./paths";

const ORGS = ["org1", "org2"];

describe("isCompanyInventoryPath", () => {
  it("файл этой вещи под локацией компании — свой", () => {
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/item9/a.jpg", "item9")).toBe(true);
    expect(isCompanyInventoryPath(ORGS, "org1/inventory/item9/1759-ab-receipt.pdf", "item9")).toBe(true);
  });

  it("чужая организация — нет", () => {
    expect(isCompanyInventoryPath(ORGS, "org3/inventory/item9/a.jpg", "item9")).toBe(false);
  });

  it("выход из папки через «..» — нет", () => {
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/item9/..", "item9")).toBe(false);
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/item9/../item8/a.jpg", "item9")).toBe(false);
    expect(isCompanyInventoryPath(ORGS, "../org2/inventory/item9/a.jpg", "item9")).toBe(false);
  });

  it("вложенная папка — нет", () => {
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/item9/sub/a.jpg", "item9")).toBe(false);
  });

  it("другая вещь или другая папка модуля — нет", () => {
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/item8/a.jpg", "item9")).toBe(false);
    expect(isCompanyInventoryPath(ORGS, "org2/sick-notes/item9/a.jpg", "item9")).toBe(false);
    expect(isCompanyInventoryPath(ORGS, "org2/inventory/a.jpg", "item9")).toBe(false);
  });

  it("пустые значения — нет", () => {
    expect(isCompanyInventoryPath(ORGS, "org2/inventory//a.jpg", "")).toBe(false);
    expect(isCompanyInventoryPath(ORGS, "", "item9")).toBe(false);
    expect(isCompanyInventoryPath([], "org2/inventory/item9/a.jpg", "item9")).toBe(false);
  });
});

describe("isItemUploadPath — новая загрузка только под головной", () => {
  it("head folder accepted for upload ref check", () => {
    expect(isItemUploadPath("head", "head/inventory/item9/1759-ab-photo.jpg", "item9")).toBe(true);
  });

  it("старая папка локации для новой загрузки не годится (только чтение записанного)", () => {
    expect(isItemUploadPath("head", "depot/inventory/item9/1759-ab-photo.jpg", "item9")).toBe(false);
  });

  it("чужая вещь, вложенная папка, «..» и пустые входы — отказ", () => {
    expect(isItemUploadPath("head", "head/inventory/item8/a.jpg", "item9")).toBe(false);
    expect(isItemUploadPath("head", "head/inventory/item9/sub/a.jpg", "item9")).toBe(false);
    expect(isItemUploadPath("head", "head/inventory/item9/../item8/a.jpg", "item9")).toBe(false);
    expect(isItemUploadPath("", "/inventory/item9/a.jpg", "item9")).toBe(false);
    expect(isItemUploadPath("head", "head/inventory//a.jpg", "")).toBe(false);
  });
});

describe("inventoryItemFolder", () => {
  it("папка вещи под локацией, со слэшем на конце", () => {
    expect(inventoryItemFolder("org1", "item9")).toBe("org1/inventory/item9/");
  });
});

describe("replacedFilesToRemove — чек хранится, фото меняется", () => {
  it("замена или удаление чека ничего не снимает: журнал ссылается на прежний Beleg", () => {
    expect(replacedFilesToRemove("receipt", "o/inventory/i/old.pdf", "o/inventory/i/new.pdf")).toEqual([]);
    expect(replacedFilesToRemove("receipt", "o/inventory/i/old.pdf", null)).toEqual([]);
  });

  it("прежнее фото снимается при замене и при удалении", () => {
    expect(replacedFilesToRemove("photo", "o/inventory/i/a.jpg", "o/inventory/i/b.jpg")).toEqual(["o/inventory/i/a.jpg"]);
    expect(replacedFilesToRemove("photo", "o/inventory/i/a.jpg", null)).toEqual(["o/inventory/i/a.jpg"]);
  });

  it("тот же путь повторно или пустое прежнее — ничего", () => {
    expect(replacedFilesToRemove("photo", "o/inventory/i/a.jpg", "o/inventory/i/a.jpg")).toEqual([]);
    expect(replacedFilesToRemove("photo", null, "o/inventory/i/a.jpg")).toEqual([]);
  });
});
