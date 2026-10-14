import { describe, expect, it } from "vitest";
import { complaintPhotoPrefix, deletableComplaintPaths, ownComplaintPhotoPaths } from "./photo-paths";

// Пути фото жалобы удаляются служебным ключом, который RLS не спрашивает:
// пропускать можно только файлы в папке жалоб своей фирмы.
describe("ownComplaintPhotoPaths", () => {
  const org = "org-1";
  it("keeps own complaint photos", () => {
    expect(ownComplaintPhotoPaths([`${org}/complaints/a.jpg`, `${org}/complaints/b.pdf`], org)).toEqual([
      `${org}/complaints/a.jpg`,
      `${org}/complaints/b.pdf`,
    ]);
  });
  it("drops other companies, other folders and path tricks", () => {
    expect(
      ownComplaintPhotoPaths(
        [
          "org-2/complaints/a.jpg",
          `${org}/employee-docs/e1/x.pdf`,
          `${org}/complaints/../employee-docs/x.pdf`,
          `${org}/complaints/`,
          `${org}/complaints/sub/a.jpg`,
        ],
        org,
      ),
    ).toEqual([]);
  });
  it("prefix ends with a slash", () => {
    expect(complaintPhotoPrefix(org)).toBe("org-1/complaints/");
  });
});

// Удаление и отмена комментария: файл остаётся под старым депо после переезда
// водителя (М7), поэтому принимается папка жалоб любой локации компании, но не чужой фирмы.
describe("deletableComplaintPaths", () => {
  const own = "org-1";
  const sibling = "org-depot-2";
  it("чужая фирма — отбрасывается", () => {
    expect(deletableComplaintPaths(["org-2/complaints/a.jpg"], [own])).toEqual([]);
  });
  it("соседнее депо компании — принимается, своя тоже", () => {
    expect(
      deletableComplaintPaths([`${sibling}/complaints/a.jpg`, `${own}/complaints/b.pdf`], [own, sibling]),
    ).toEqual([`${sibling}/complaints/a.jpg`, `${own}/complaints/b.pdf`]);
  });
  it("другие папки и обходы пути — отбрасываются", () => {
    expect(
      deletableComplaintPaths(
        [`${sibling}/employee-docs/x.pdf`, `${own}/complaints/../employee-docs/x.pdf`, `${own}/complaints/`],
        [own, sibling],
      ),
    ).toEqual([]);
  });
  it("без списка локаций — ничего", () => {
    expect(deletableComplaintPaths([`${own}/complaints/a.jpg`], [])).toEqual([]);
  });
});
