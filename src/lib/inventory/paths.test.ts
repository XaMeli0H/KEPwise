// Граница служебного ключа для файлов вещи: фото и чек лежат в
// documents/<локация>/inventory/<вещь>/<имя>. После переноса вещи в другую
// локацию файлы остаются под прежней — поэтому сверка со списком локаций
// компании, а не с текущей организацией строки.
import { describe, expect, it } from "vitest";
import { inventoryItemFolder, isCompanyInventoryPath } from "./paths";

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

describe("inventoryItemFolder", () => {
  it("папка вещи под локацией, со слэшем на конце", () => {
    expect(inventoryItemFolder("org1", "item9")).toBe("org1/inventory/item9/");
  });
});
