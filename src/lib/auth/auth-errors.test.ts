import { describe, it, expect } from "vitest";
import { authErrorKey } from "./auth-errors";

describe("authErrorKey", () => {
  it("занятый email → emailExists", () => {
    expect(authErrorKey("A user with this email address has already been registered")).toBe(
      "emailExists",
    );
    expect(authErrorKey("Email already exists")).toBe("emailExists");
  });

  it("невалидный формат → emailInvalid", () => {
    expect(authErrorKey("Unable to validate email address: invalid format")).toBe("emailInvalid");
  });

  it("кулдаун отправки → inviteRateLimited", () => {
    expect(authErrorKey("For security purposes, you can only request this after 60 seconds")).toBe(
      "inviteRateLimited",
    );
    expect(authErrorKey("email rate limit exceeded")).toBe("inviteRateLimited");
  });

  it("сломанная почта → emailSendFailed", () => {
    expect(authErrorKey("Error sending invite email")).toBe("emailSendFailed");
  });

  it("смена пароля: английский GoTrue не доезжает до экрана (L14)", () => {
    expect(authErrorKey("New password should be different from the old password.")).toBe("errPasswordSame");
    expect(authErrorKey("Password should be at least 6 characters.")).toBe("passwordTooShort");
    expect(authErrorKey("Auth session missing!")).toBe("errSessionExpired");
    expect(authErrorKey("AAL2 session is required to update email or password when MFA is enabled.")).toBe("errTwoFaCodeRequired");
  });

  it("неизвестное и пустое → error", () => {
    expect(authErrorKey("boom")).toBe("error");
    expect(authErrorKey(undefined)).toBe("error");
    expect(authErrorKey("")).toBe("error");
  });
});
