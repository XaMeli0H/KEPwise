import { describe, expect, it } from "vitest";
import {
  PUSH_REPEAT_MS,
  buildChatPushPayload,
  firstName,
  isDeadSubscription,
  isPushServiceEndpoint,
  pickPushRecipients,
  pushPreview,
  pushSkipReason,
  pushTopic,
  shortUserAgent,
  type PushReadState,
} from "./push-rules";

const NOW = Date.parse("2026-09-28T10:00:00Z");
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const MSG = at(0);
const read = (r: Partial<PushReadState>): PushReadState => ({
  muted: false,
  last_push_at: null,
  last_read_message_at: null,
  viewing_at: null,
  ...r,
});

describe("кому слать push (Р5, Р13)", () => {
  it("автору — никогда", () => {
    expect(pushSkipReason({ userId: "a", authorId: "a", read: null, messageAt: MSG, now: NOW })).toBe("author");
  });
  it("человек без строки «прочитано» — первая серия, шлём", () => {
    expect(pushSkipReason({ userId: "b", authorId: "a", read: undefined, messageAt: MSG, now: NOW })).toBeNull();
  });
  it("выключил уведомления фирмы — не шлём", () => {
    expect(pushSkipReason({ userId: "b", authorId: "a", read: read({ muted: true }), messageAt: MSG, now: NOW })).toBe("muted");
  });
  it("читает чат сейчас (пульс моложе 45 с) — не шлём; пульс старше — шлём", () => {
    expect(pushSkipReason({ userId: "b", authorId: "a", read: read({ viewing_at: at(10_000) }), messageAt: MSG, now: NOW })).toBe("viewing");
    expect(pushSkipReason({ userId: "b", authorId: "a", read: read({ viewing_at: at(60_000) }), messageAt: MSG, now: NOW })).toBeNull();
  });
  it("сообщение уже прочитано — не шлём", () => {
    expect(pushSkipReason({ userId: "b", authorId: "a", read: read({ last_read_message_at: MSG }), messageAt: MSG, now: NOW })).toBe("read");
  });
  it("та же непрочитанная серия: второй push не раньше 15 минут", () => {
    const r = read({ last_push_at: at(5 * 60_000), last_read_message_at: at(60 * 60_000) });
    expect(pushSkipReason({ userId: "b", authorId: "a", read: r, messageAt: MSG, now: NOW })).toBe("series");
    const r2 = read({ last_push_at: at(PUSH_REPEAT_MS), last_read_message_at: at(60 * 60_000) });
    expect(pushSkipReason({ userId: "b", authorId: "a", read: r2, messageAt: MSG, now: NOW })).toBeNull();
    const r3 = read({ last_push_at: at(PUSH_REPEAT_MS - 1), last_read_message_at: at(60 * 60_000) });
    expect(pushSkipReason({ userId: "b", authorId: "a", read: r3, messageAt: MSG, now: NOW })).toBe("series");
  });
  it("прочитал после прошлого push — новая серия, шлём сразу", () => {
    // push был по сообщению 3 минуты назад; человек прочитал это сообщение.
    const r = read({ last_push_at: at(3 * 60_000), last_read_message_at: at(3 * 60_000) });
    expect(pushSkipReason({ userId: "b", authorId: "a", read: r, messageAt: MSG, now: NOW })).toBeNull();
  });
  it("шквал из 30 сообщений за 10 минут — один push", () => {
    let state = read({});
    let pushes = 0;
    for (let i = 0; i < 30; i++) {
      const msgAt = new Date(NOW + i * 20_000).toISOString();
      if (pushSkipReason({ userId: "b", authorId: "a", read: state, messageAt: msgAt, now: NOW + i * 20_000 }) === null) {
        pushes++;
        state = { ...state, last_push_at: msgAt };
      }
    }
    expect(pushes).toBe(1);
  });
  it("pickPushRecipients: только те, кому можно, без повторов", () => {
    const reads = new Map<string, PushReadState>([
      ["muted", read({ muted: true })],
      ["viewer", read({ viewing_at: at(1000) })],
    ]);
    expect(
      pickPushRecipients({ memberIds: ["a", "b", "b", "muted", "viewer"], authorId: "a", reads, messageAt: MSG, now: NOW }),
    ).toEqual(["b"]);
  });
});

const labels = { support: "Поддержка KEPwise", photo: "📷 фото", file: "📎 файл", someone: "Кто-то" };

describe("текст push (В5)", () => {
  it("«Имя: первые 40 знаков…» и фирма; только имя, без фамилии", () => {
    const body = "Завтра склад закрыт с 8 до 12, все туры выезжают из Nord, ключи у Петра";
    const p = buildChatPushPayload({
      companyId: "c1",
      companyName: "Muster GmbH",
      senderName: "Иван Петров",
      isSupport: false,
      body,
      attachmentKinds: [],
      labels,
    });
    expect(p.title).toBe("KEPwise · Muster GmbH");
    expect(p.body.startsWith("Иван: ")).toBe(true);
    expect(p.body).not.toContain("Петров");
    expect(p.body.endsWith("…")).toBe(true);
    // В payload нет текста дальше 40 графем.
    expect(JSON.stringify(p)).not.toContain("ключи у Петра");
    expect([...new Intl.Segmenter().segment(p.body.slice("Иван: ".length, -1))].length).toBeLessThanOrEqual(40);
    expect(p.tag).toBe("chat:c1");
    expect(p.url).toBe("/chat?company=c1");
  });
  it("эмодзи и флаги не режутся пополам", () => {
    const body = "🇩🇪".repeat(45);
    const preview = pushPreview(body);
    expect(preview).toBe("🇩🇪".repeat(40) + "…");
  });
  it("переводы строк — в одну строку", () => {
    expect(pushPreview("Привет\n\nвсем")).toBe("Привет всем");
  });
  it("вложение без текста — «📷 фото» / «📎 файл», имени файла нет", () => {
    const photo = buildChatPushPayload({ companyId: "c", companyName: "F", senderName: "Anna", isSupport: false, body: "", attachmentKinds: ["image", "image"], labels });
    expect(photo.body).toBe("Anna: 📷 фото");
    const file = buildChatPushPayload({ companyId: "c", companyName: "F", senderName: "Anna", isSupport: false, body: null, attachmentKinds: ["image", "file"], labels });
    expect(file.body).toBe("Anna: 📎 файл");
  });
  it("хост KEPwise не член фирмы — «Поддержка KEPwise», не его имя", () => {
    const p = buildChatPushPayload({ companyId: "c", companyName: "F", senderName: "Ruslan X", isSupport: true, body: "Готово", attachmentKinds: [], labels });
    expect(p.body).toBe("Поддержка KEPwise: Готово");
  });
  it("без имени — «Кто-то»", () => {
    expect(firstName("  ")).toBe("");
    const p = buildChatPushPayload({ companyId: "c", companyName: "F", senderName: "", isSupport: false, body: "Hi", attachmentKinds: [], labels });
    expect(p.body).toBe("Кто-то: Hi");
  });
});

describe("подписки", () => {
  it("мёртвая подписка — 404 и 410, остальное — нет", () => {
    expect(isDeadSubscription(404)).toBe(true);
    expect(isDeadSubscription(410)).toBe(true);
    expect(isDeadSubscription(429)).toBe(false);
    expect(isDeadSubscription(500)).toBe(false);
    expect(isDeadSubscription(null)).toBe(false);
  });
  it("Topic — не длиннее 32 знаков base64url", () => {
    const topic = pushTopic("0b0c8a2e-1f4e-4c55-9a51-4a3b7d9e2f10");
    expect(topic.length).toBeLessThanOrEqual(32);
    expect(topic).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it("коротко об устройстве", () => {
    expect(
      shortUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"),
    ).toBe("iPhone · Safari");
    expect(shortUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36")).toBe(
      "Android · Chrome",
    );
    expect(shortUserAgent(null)).toBe("");
  });
  it("оболочка приложения KEPwiseApp", () => {
    const wk = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KEPwiseApp/1.0";
    expect(shortUserAgent(wk)).toBe("KEPwise App · iPhone");
    expect(shortUserAgent(wk.replace("iPhone;", "iPad;"))).toBe("KEPwise App · iPad");
    // На iPad WKWebView представляется компьютером: слова «iPad» в UA нет (11.11).
    expect(
      shortUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) KEPwiseApp"),
    ).toBe("KEPwise App · iPad");
  });
});

describe("адрес подписки — только push-сервис браузера (SSRF)", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:APA91",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://web.push.apple.com/QGx8",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
  ])("пускаем %s", (e) => expect(isPushServiceEndpoint(e)).toBe(true));
  it.each([
    "http://fcm.googleapis.com/fcm/send/x",
    "https://fcm.googleapis.com.evil.com/x",
    "https://evil.com/fcm.googleapis.com/",
    "https://user@fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/x",
    "not a url",
    42,
  ])("не пускаем %s", (e) => expect(isPushServiceEndpoint(e)).toBe(false));
});

describe("push: скрытый автор", () => {
  it("скрывший автора push не получает", () => {
    expect(
      pickPushRecipients({
        memberIds: ["u1", "u2"],
        authorId: "a",
        reads: new Map(),
        messageAt: new Date().toISOString(),
        now: Date.now(),
        mutedBy: new Set(["u2"]),
      }),
    ).toEqual(["u1"]);
  });
});
