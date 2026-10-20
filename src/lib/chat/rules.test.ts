import { describe, expect, it } from "vitest";
import {
  buildFeed,
  canDeleteMessage,
  canEditMessage,
  chatErrorCode,
  dayLabel,
  firstUnread,
  mergeMessages,
  messageDay,
  readMark,
  tombstoneKey,
  unreadLabel,
  CHAT_ERROR_KEYS,
} from "./rules";

const ME = "u-me";
const OTHER = "u-other";
const NOW = Date.parse("2026-09-28T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

describe("окна правки и удаления (решение владельца 28.09)", () => {
  it("своё правится 1 час, не дольше", () => {
    expect(canEditMessage({ author_id: ME, created_at: ago(59), deleted_at: null }, ME, NOW)).toBe(true);
    expect(canEditMessage({ author_id: ME, created_at: ago(61), deleted_at: null }, ME, NOW)).toBe(false);
  });
  it("чужое и удалённое не правится", () => {
    expect(canEditMessage({ author_id: OTHER, created_at: ago(1), deleted_at: null }, ME, NOW)).toBe(false);
    expect(canEditMessage({ author_id: ME, created_at: ago(1), deleted_at: ago(0) }, ME, NOW)).toBe(false);
  });
  it("своё удаляется 3 часа", () => {
    expect(canDeleteMessage({ author_id: ME, created_at: ago(179), deleted_at: null }, ME, false, NOW)).toBe(true);
    expect(canDeleteMessage({ author_id: ME, created_at: ago(181), deleted_at: null }, ME, false, NOW)).toBe(false);
  });
  it("админ удаляет чужое тоже только 3 часа; не админ — никогда", () => {
    expect(canDeleteMessage({ author_id: OTHER, created_at: ago(10), deleted_at: null }, ME, true, NOW)).toBe(true);
    expect(canDeleteMessage({ author_id: OTHER, created_at: ago(200), deleted_at: null }, ME, true, NOW)).toBe(false);
    expect(canDeleteMessage({ author_id: OTHER, created_at: ago(10), deleted_at: null }, ME, false, NOW)).toBe(false);
  });
  it("битая дата — окна нет", () => {
    expect(canEditMessage({ author_id: ME, created_at: "x", deleted_at: null }, ME, NOW)).toBe(false);
  });
});

describe("надгробия и отметки", () => {
  it("подпись по delete_kind", () => {
    expect(tombstoneKey("author")).toBe("chatDeleted");
    expect(tombstoneKey("admin")).toBe("chatDeletedByAdmin");
    expect(tombstoneKey("erasure")).toBe("chatDeletedErased");
    expect(tombstoneKey(null)).toBe("chatDeleted");
    expect(tombstoneKey("platform")).toBe("chatDeletedByPlatform");
  });
  it("✓ — отправлено, ✓✓ — кто-то дочитал; у чужого и удалённого отметки нет", () => {
    const m = { author_id: ME, created_at: ago(5), deleted_at: null };
    expect(readMark(m, ME, null)).toBe("sent");
    expect(readMark(m, ME, ago(10))).toBe("sent");
    expect(readMark(m, ME, ago(5))).toBe("read");
    expect(readMark(m, ME, ago(1))).toBe("read");
    expect(readMark({ ...m, author_id: OTHER }, ME, ago(1))).toBeNull();
    expect(readMark({ ...m, deleted_at: ago(1) }, ME, ago(1))).toBeNull();
  });
  it("99+", () => {
    expect(unreadLabel(0)).toBe("");
    expect(unreadLabel(-3)).toBe("");
    expect(unreadLabel(1)).toBe("1");
    expect(unreadLabel(99)).toBe("99");
    expect(unreadLabel(100)).toBe("99+");
  });
});

describe("дни в поясе фирмы, а не в UTC", () => {
  it("00:30 по Берлину — уже сегодня, хотя в UTC ещё вчера", () => {
    // 27.09 22:30 UTC = 28.09 00:30 CEST
    expect(messageDay("2026-09-27T22:30:00Z", "Europe/Berlin")).toBe("2026-09-28");
    expect(messageDay("2026-09-27T22:30:00Z", "UTC")).toBe("2026-09-27");
  });
  it("Сегодня / Вчера / дата; прошлый год — с годом", () => {
    expect(dayLabel("2026-09-28", "2026-09-28")).toEqual({ key: "chatToday" });
    expect(dayLabel("2026-09-27", "2026-09-28")).toEqual({ key: "chatYesterday" });
    expect(dayLabel("2026-09-12", "2026-09-28")).toEqual({ date: "12.09." });
    expect(dayLabel("2025-12-31", "2026-01-01")).toEqual({ key: "chatYesterday" });
    expect(dayLabel("2025-12-30", "2026-01-01")).toEqual({ date: "30.12.2025" });
  });
  it("лента: разделитель дня и «Новые сообщения» над первым непрочитанным", () => {
    const msgs = [
      { id: "a", created_at: "2026-09-27T20:00:00Z", author_id: OTHER, deleted_at: null },
      { id: "b", created_at: "2026-09-27T22:30:00Z", author_id: OTHER, deleted_at: null },
      { id: "c", created_at: "2026-09-28T08:00:00Z", author_id: ME, deleted_at: null },
    ];
    const first = firstUnread(msgs, ME, "2026-09-27T20:00:00Z");
    expect(first).toBe("b");
    const feed = buildFeed(msgs, "Europe/Berlin", first);
    expect(feed.map((i) => (i.type === "msg" ? i.msg.id : i.type === "day" ? i.day : "NEW"))).toEqual([
      "2026-09-27",
      "a",
      "2026-09-28",
      "NEW",
      "b",
      "c",
    ]);
  });
  it("без отметки «прочитано» разделителя нет; свои и удалённые — не непрочитанные", () => {
    const msgs = [
      { id: "a", created_at: ago(3), author_id: ME, deleted_at: null },
      { id: "b", created_at: ago(2), author_id: OTHER, deleted_at: ago(1) },
    ];
    expect(firstUnread(msgs, ME, null)).toBeNull();
    expect(firstUnread(msgs, ME, ago(10))).toBeNull();
  });
});

describe("страницы и коды", () => {
  it("слияние страниц без повторов и по времени, при равном времени — по id", () => {
    const a = [{ id: "2", created_at: "2026-01-01T00:00:01Z" }, { id: "3", created_at: "2026-01-01T00:00:02Z" }];
    const b = [{ id: "1", created_at: "2026-01-01T00:00:01Z" }, { id: "3", created_at: "2026-01-01T00:00:02Z" }];
    expect(mergeMessages(a, b).map((m) => m.id)).toEqual(["1", "2", "3"]);
  });
  it("коды базы — в ключи словаря; неизвестное — «error»", () => {
    expect(chatErrorCode("chat_rate_limited")).toBe("chat_rate_limited");
    expect(chatErrorCode("forbidden")).toBe("forbidden");
    expect(chatErrorCode("duplicate key value")).toBe("error");
    expect(CHAT_ERROR_KEYS.chat_edit_window_passed).toBe("chatErrEditWindow");
  });
});

import { initials, memberDisplayName, onlineCount, onlineList, roleBadgeKey } from "./rules";

describe("роли и «в сети»", () => {
  it("значок: владелец, админ, никто", () => {
    expect(roleBadgeKey("owner")).toBe("owner");
    expect(roleBadgeKey("admin")).toBe("chatRoleAdmin");
    expect(roleBadgeKey(null)).toBeNull();
    expect(roleBadgeKey(undefined)).toBeNull();
    // Хост KEPwise не из этой фирмы — только «Поддержка KEPwise», не админ.
    expect(roleBadgeKey("support")).toBe("chatSupportBadge");
  });
  it("в сети — только участники; недавно ушедшие ≤ 15 мин; сначала онлайн", () => {
    const members = [
      { id: "a", name: "Anna", role: "admin" as const },
      { id: "b", name: "Bert" },
      { id: "c", name: "Carl" },
      { id: "d", name: "Dora" },
    ];
    const list = onlineList(members, ["b", "a", "support-x"], { c: NOW - 5 * 60_000, d: NOW - 20 * 60_000 }, NOW);
    expect(list.map((e) => [e.id, e.minutesAgo])).toEqual([["a", null], ["b", null], ["c", 5]]);
    expect(list[0].role).toBe("admin");
    expect(onlineCount(members, ["b", "a", "support-x"])).toBe(2);
  });
  it("инициалы", () => {
    expect(initials("Eval Bot")).toBe("EB");
    expect(initials("petru")).toBe("P");
    expect(initials("  ")).toBe("?");
  });
});

import { beforeCursor } from "./feed";

describe("курсор ленты", () => {
  it("строго раньше пары (created_at, id), время в кавычках", () => {
    expect(beforeCursor({ created_at: "2026-09-28T10:00:00.5+00:00", id: "abc" })).toBe(
      'created_at.lt."2026-09-28T10:00:00.5+00:00",and(created_at.eq."2026-09-28T10:00:00.5+00:00",id.lt.abc)',
    );
  });
});

import { catchUpPlan, CHAT_CATCHUP_LIMIT } from "./rules";
import { afterCursor } from "./feed";

describe("дозапрос после переподключения (§ 7)", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));
  it("ничего не пропущено — вливать нечего", () => {
    expect(catchUpPlan(rows(0))).toEqual({ kind: "merge", messages: [] });
  });
  it("до лимита включительно — вливаем все, середина не теряется", () => {
    const r = rows(CHAT_CATCHUP_LIMIT);
    const plan = catchUpPlan(r);
    expect(plan.kind).toBe("merge");
    expect(plan.kind === "merge" && plan.messages.length).toBe(CHAT_CATCHUP_LIMIT);
  });
  it("больше лимита (пришла лишняя строка) — перечитать конец ленты", () => {
    expect(catchUpPlan(rows(CHAT_CATCHUP_LIMIT + 1))).toEqual({ kind: "reload" });
    expect(catchUpPlan(rows(4), 3)).toEqual({ kind: "reload" });
  });
  it("лимит дозапроса — 200", () => {
    expect(CHAT_CATCHUP_LIMIT).toBe(200);
  });
  it("курсор «строго позже» — зеркало «строго раньше» по (created_at, id)", () => {
    const c = { created_at: "2026-09-28T10:00:00.123+00:00", id: "abc" };
    expect(afterCursor(c)).toBe('created_at.gt."2026-09-28T10:00:00.123+00:00",and(created_at.eq."2026-09-28T10:00:00.123+00:00",id.gt.abc)');
    expect(afterCursor(c).replaceAll(".gt.", ".lt.")).toBe(beforeCursor(c));
  });
});

describe("memberDisplayName", () => {
  it("владелец без имени — названием фирмы", () => {
    expect(memberDisplayName("", "owner", "Sigma Spedition Inh. Ionel Coban")).toBe("Sigma Spedition Inh. Ionel Coban");
    expect(memberDisplayName(null, "owner", "BRO LOGISTIK GmbH")).toBe("BRO LOGISTIK GmbH");
  });
  it("своё имя важнее названия фирмы", () => {
    expect(memberDisplayName(" Ionel Coban ", "owner", "Sigma")).toBe("Ionel Coban");
  });
  it("не владелец без имени остаётся пустым — экран рисует «—»", () => {
    expect(memberDisplayName("", "admin", "Sigma")).toBe("");
    expect(memberDisplayName("", null, "Sigma")).toBe("");
  });
});

describe("фото участника в чате (17.10)", () => {
  it("версия — имя файла фото: новое фото — новый адрес, кеш браузера не мешает", async () => {
    const { avatarVersion, chatAvatarSrc } = await import("./rules");
    expect(avatarVersion("org/employees/emp/photo-1729.webp")).toBe("photo-1729.webp");
    expect(chatAvatarSrc("u1", "photo-1729.webp")).toBe("/chat/avatar/u1?v=photo-1729.webp");
    expect(chatAvatarSrc("u1", avatarVersion("org/employees/emp/photo-2000.webp"))).not.toBe(
      chatAvatarSrc("u1", "photo-1729.webp"),
    );
  });
});
