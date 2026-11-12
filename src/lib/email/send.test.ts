// sendEmail: отказ почтовой службы и отсутствие ключа оставляют строку в журнале сервера.
// 12.11.2026: письмо с итогом месяца не пришло, а в журнале не было причины — `false` без слов.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSecret = vi.fn();
vi.mock("@/lib/platform/secrets", () => ({ getSecret }));

const { sendEmail } = await import("./send");

const KEY = "re_test_secret_key";
const TO = "owner@example.com";

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
const fetchMock = vi.fn();

function logged(spy: ReturnType<typeof vi.spyOn>): string {
  return spy.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
}

beforeEach(() => {
  getSecret.mockReset().mockResolvedValue(KEY);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  error.mockRestore();
  warn.mockRestore();
});

describe("sendEmail", () => {
  it("письмо принято — true и ни одной строки об отказе", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("ключа нет — false, запроса нет, в журнале сказано про ключ", async () => {
    getSecret.mockResolvedValue(null);
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logged(warn)).toContain("RESEND_API_KEY");
  });

  it("служба отказала — false, в журнале код ответа и её сообщение", async () => {
    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ statusCode: 403, name: "validation_error", message: "The kepwise.de domain is not verified." }),
      { status: 403 },
    ));
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(false);
    const text = logged(error);
    expect(text).toContain("403");
    expect(text).toContain("validation_error");
    expect(text).toContain("The kepwise.de domain is not verified.");
  });

  it("в журнал не попадают ни ключ, ни адреса — даже если их повторила служба", async () => {
    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ name: "validation_error", message: `You can only send testing emails to your own email address (${TO}).` }),
      { status: 403 },
    ));
    await sendEmail(TO, "Тема", "<p>Текст</p>");
    const text = logged(error);
    expect(text).not.toContain(TO);
    expect(text).not.toContain(KEY);
    expect(text).toContain("You can only send testing emails");
  });

  it("служба повторила ключ в тексте отказа — в журнале вместо него «<ключ>»", async () => {
    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ name: "invalid_api_key", message: `API key ${KEY} is invalid` }),
      { status: 401 },
    ));
    await sendEmail(TO, "Тема", "<p>Текст</p>");
    const text = logged(error);
    expect(text).not.toContain(KEY);
    expect(text).toContain("<ключ>");
    expect(text).toContain("invalid_api_key");
  });

  it("ответ не JSON — в журнале начало текста, не длиннее 300 знаков", async () => {
    fetchMock.mockResolvedValue(new Response("x".repeat(2000), { status: 502 }));
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(false);
    const text = logged(error);
    expect(text).toContain("502");
    expect(text.length).toBeLessThan(400);
  });

  it("сеть упала — false и строка в журнале, исключения наружу нет", async () => {
    fetchMock.mockRejectedValue(new Error("fetch failed"));
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(false);
    expect(logged(error)).toContain("fetch failed");
  });

  it("запрос к службе ограничен по времени: сигнал передан, обрыв по таймауту — false и строка в журнале", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    await sendEmail(TO, "Тема", "<p>Текст</p>");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    fetchMock.mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    expect(await sendEmail(TO, "Тема", "<p>Текст</p>")).toBe(false);
    expect(logged(error)).toContain("timeout");
  });

  it("пустой адрес — false без запроса", async () => {
    expect(await sendEmail("  ", "Тема", "<p>Текст</p>")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
