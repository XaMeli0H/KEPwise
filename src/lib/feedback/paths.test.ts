import { describe, expect, it } from "vitest";
import { isValidFeedbackPhotoPath } from "./paths";

const ORG = "0d3271ae-e0e5-4f2a-9ada-c0d794046f59";
const UUID = "12345678-1234-1234-1234-123456789abc";

describe("isValidFeedbackPhotoPath", () => {
  it("accepts <org>/feedback/<uuid>.jpg", () => {
    expect(isValidFeedbackPhotoPath(ORG, `${ORG}/feedback/${UUID}.jpg`)).toBe(true);
  });

  it("rejects another org's path", () => {
    const other = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    expect(isValidFeedbackPhotoPath(ORG, `${other}/feedback/${UUID}.jpg`)).toBe(false);
  });

  it("rejects other folders and traversal", () => {
    expect(isValidFeedbackPhotoPath(ORG, `${ORG}/complaints/${UUID}.jpg`)).toBe(false);
    expect(isValidFeedbackPhotoPath(ORG, `${ORG}/feedback/../x/${UUID}.jpg`)).toBe(false);
    expect(isValidFeedbackPhotoPath(ORG, `${ORG}/feedback/${UUID}.pdf`)).toBe(false);
    expect(isValidFeedbackPhotoPath(ORG, `${ORG}/feedback/evil.jpg`)).toBe(false);
  });
});
