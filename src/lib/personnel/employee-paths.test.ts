// Граница служебного ключа для файлов сотрудника (ночной аудит 27.09, S2-M2/S3-M4):
// после переезда файл лежит под старым депо — путь сверяется с локациями
// компании и с папкой именно этого сотрудника.
import { describe, expect, it } from "vitest";
import { employeeFolders, isCompanyEmployeePath } from "./employee-paths";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const X = "33333333-3333-3333-3333-333333333333";
const E = "44444444-4444-4444-4444-444444444444";
const F = "55555555-5555-5555-5555-555555555555";

describe("isCompanyEmployeePath", () => {
  it("своя папка под любой локацией компании", () => {
    expect(isCompanyEmployeePath(`${A}/employee-docs/${E}/1.pdf`, [A, B], E, "employee-docs")).toBe(true);
    expect(isCompanyEmployeePath(`${B}/employee-docs/${E}/1.pdf`, [A, B], E, "employee-docs")).toBe(true);
    expect(isCompanyEmployeePath(`${B}/employees/${E}/photo.jpg`, [A, B], E, "employees")).toBe(true);
  });

  it("чужая фирма, чужой сотрудник, чужая папка, вложенные пути — нет", () => {
    expect(isCompanyEmployeePath(`${X}/employee-docs/${E}/1.pdf`, [A, B], E, "employee-docs")).toBe(false);
    expect(isCompanyEmployeePath(`${A}/employee-docs/${F}/1.pdf`, [A, B], E, "employee-docs")).toBe(false);
    expect(isCompanyEmployeePath(`${A}/sick-notes/${E}/1.pdf`, [A, B], E, "employee-docs")).toBe(false);
    expect(isCompanyEmployeePath(`${A}/employee-docs/${E}/../x.pdf`, [A, B], E, "employee-docs")).toBe(false);
    expect(isCompanyEmployeePath(`${A}/employee-docs/${E}/`, [A, B], E, "employee-docs")).toBe(false);
    expect(isCompanyEmployeePath(`${A}/employee-docs//1.pdf`, [A, B], "", "employee-docs")).toBe(false);
  });

  it("стирание по ст. 17 обходит все три папки во всех локациях", () => {
    expect(employeeFolders([A, B], E)).toEqual([
      `${A}/employee-docs/${E}`,
      `${A}/sick-notes/${E}`,
      `${A}/employees/${E}`,
      `${B}/employee-docs/${E}`,
      `${B}/sick-notes/${E}`,
      `${B}/employees/${E}`,
    ]);
  });
});
