// Сторож push в service worker (203): public/sw.js исполняется в песочнице с
// поддельным `self`, и мы проверяем поведение, а не текст: push показывает
// уведомление с тегом фирмы, тап открывает чат ИМЕННО этой фирмы, чужой
// адрес из payload не открывается.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync("public/sw.js", "utf8");
const ORIGIN = "https://kepwise.de";

function loadWorker(windows: { url: string; navigate?: (u: string) => Promise<unknown> }[] = []) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const navigated: string[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      handlers[type] = fn;
    },
    registration: {
      showNotification: (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () =>
        Promise.resolve(
          windows.map((w) => ({
            url: w.url,
            focus() {
              return Promise.resolve({
                navigate: (u: string) => {
                  navigated.push(u);
                  return w.navigate ? w.navigate(u) : Promise.resolve();
                },
              });
            },
          })),
        ),
      openWindow: (u: string) => {
        opened.push(u);
        return Promise.resolve(null);
      },
      claim: () => Promise.resolve(),
    },
    skipWaiting: () => Promise.resolve(),
  };
  runInNewContext(SOURCE, { self, caches: {}, fetch: vi.fn(), URL, Promise, console });
  const fire = async (type: string, event: Record<string, unknown>) => {
    let wait: Promise<unknown> = Promise.resolve();
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  };
  return { handlers, shown, opened, navigated, fire };
}

const payload = (data: unknown) => ({ data: { json: () => data } });

describe("public/sw.js — push чата", () => {
  it("есть оба обработчика", () => {
    const w = loadWorker();
    expect(typeof w.handlers.push).toBe("function");
    expect(typeof w.handlers.notificationclick).toBe("function");
  });

  it("push показывает уведомление с тегом фирмы и ссылкой на её чат", async () => {
    const w = loadWorker();
    await w.fire("push", payload({ title: "KEPwise · Muster", body: "Иван: привет", tag: "chat:c1", url: "/chat?company=c1", companyId: "c1" }));
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0].title).toBe("KEPwise · Muster");
    expect(w.shown[0].options.body).toBe("Иван: привет");
    expect(w.shown[0].options.tag).toBe("chat:c1");
    expect((w.shown[0].options.data as { url: string }).url).toBe("/chat?company=c1");
  });

  it("битый или чужой payload — всё равно уведомление, но ссылка только на свой /chat", async () => {
    const w = loadWorker();
    await w.fire("push", { data: { json: () => { throw new Error("bad"); } } });
    await w.fire("push", payload({ title: "x", url: "https://evil.example/phish" }));
    await w.fire("push", payload({ title: "x", url: "//evil.example/phish" }));
    await w.fire("push", payload({ title: "x", url: "/\\evil.example/phish" }));
    expect(w.shown).toHaveLength(4);
    for (const n of w.shown.slice(1)) expect((n.options.data as { url: string }).url).toBe("/chat");
  });

  it("тап без открытого окна — новое окно на чат нужной фирмы", async () => {
    const w = loadWorker();
    const close = vi.fn();
    await w.fire("notificationclick", { notification: { close, data: { url: "/chat?company=c2" } } });
    expect(close).toHaveBeenCalled();
    expect(w.opened).toEqual([`${ORIGIN}/chat?company=c2`]);
  });

  it("тап при открытом KEPwise — фокус и переход в том же окне", async () => {
    const w = loadWorker([{ url: `${ORIGIN}/fleet` }]);
    await w.fire("notificationclick", { notification: { close() {}, data: { url: "/chat?company=c2" } } });
    expect(w.navigated).toEqual([`${ORIGIN}/chat?company=c2`]);
    expect(w.opened).toEqual([]);
  });

  it("окно не под этим SW (navigate отказал) — открываем новое", async () => {
    const w = loadWorker([{ url: `${ORIGIN}/fleet`, navigate: () => Promise.reject(new Error("not controlled")) }]);
    await w.fire("notificationclick", { notification: { close() {}, data: { url: "/chat?company=c2" } } });
    expect(w.opened).toEqual([`${ORIGIN}/chat?company=c2`]);
  });
});
