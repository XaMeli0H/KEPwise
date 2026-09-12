// Сторож границы для удаления сервисным ключом: путь только из своей папки.
import { describe, expect, it } from "vitest";
import { isOwnedObjectPath } from "./owned-path";

const ORG = "11111111-1111-1111-1111-111111111111";
const EMP = "22222222-2222-2222-2222-222222222222";
const prefix = `${ORG}/employee-docs/${EMP}/`;

describe("isOwnedObjectPath", () => {
  it("принимает файл в своей папке", () => {
    expect(isOwnedObjectPath(`${prefix}1757700000000-vertrag.pdf`, prefix)).toBe(true);
  });
  it("отклоняет чужую организацию, чужого сотрудника и другие папки бакета", () => {
    expect(isOwnedObjectPath(`33333333-3333-3333-3333-333333333333/employee-docs/${EMP}/a.pdf`, prefix)).toBe(false);
    expect(isOwnedObjectPath(`${ORG}/employee-docs/44444444-4444-4444-4444-444444444444/a.pdf`, prefix)).toBe(false);
    expect(isOwnedObjectPath(`${ORG}/pq-notices/${EMP}/hinweis.html`, prefix)).toBe(false);
    expect(isOwnedObjectPath(`${ORG}/employees/${EMP}/photo.jpg`, prefix)).toBe(false);
  });
  it("отклоняет вложенные сегменты, пустое имя и точки", () => {
    expect(isOwnedObjectPath(`${prefix}sub/a.pdf`, prefix)).toBe(false);
    expect(isOwnedObjectPath(`${prefix}../x.pdf`, prefix)).toBe(false);
    expect(isOwnedObjectPath(prefix, prefix)).toBe(false);
    expect(isOwnedObjectPath(`${prefix}..`, prefix)).toBe(false);
  });
  it("префикс обязан кончаться слэшем — иначе <org>-x проходил бы как <org>", () => {
    expect(isOwnedObjectPath(`${ORG}-x/a.pdf`, `${ORG}`)).toBe(false);
  });
});
