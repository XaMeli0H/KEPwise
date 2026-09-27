import { describe, expect, it } from "vitest";
import { complaintPhotoPrefix, ownComplaintPhotoPaths } from "./photo-paths";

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
