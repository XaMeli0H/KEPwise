// Разбор лент инцидентов для `npm run deploy:wait` (scripts/deploy-wait.mjs): деплой не
// стартовал — сначала страницы статуса. 12.10.2026 два часа искали причину в проекте, а
// она с 15:35 лежала в ленте Vercel (сбой на стороне GitHub).
import { describe, expect, it } from "vitest";
import { parseIncidents, relevantIncidents } from "../../../scripts/deploy-wait.mjs";

const entry = (title: string, updated: string, content: string) =>
  `<entry><id>x</id><published>${updated}</published><updated>${updated}</updated><title>${title}</title><content type="html">${content}</content></entry>`;
const feed = `<feed>${[
  entry("Increased build &amp; deployment failures", "2026-10-12T16:11:18Z", "&lt;p&gt;&lt;small&gt;Oct &lt;var&gt;12&lt;/var&gt;, 16:10 UTC&lt;/small&gt; &lt;strong&gt;Update&lt;/strong&gt; - still failing.&lt;/p&gt;&lt;p&gt;Oct 12, 13:35 UTC Investigating - builds fail to start&lt;/p&gt;"),
  entry("Delays in Drains", "2026-10-12T15:00:00Z", "&lt;p&gt;Oct 12, 15:00 UTC &lt;strong&gt;Resolved&lt;/strong&gt; - recovered. Oct 12, 14:00 UTC Investigating&lt;/p&gt;"),
  entry("Old outage", "2026-10-10T01:37:00Z", "&lt;p&gt;Oct 10, 01:37 UTC Resolved - recovered.&lt;/p&gt;"),
  entry("Forgotten", "2026-10-09T01:00:00Z", "&lt;p&gt;Oct 9, 01:00 UTC Investigating - something&lt;/p&gt;"),
].join("")}</feed>`;
const NOW = Date.parse("2026-10-12T17:00:00Z");

describe("deploy-wait: ленты инцидентов", () => {
  it("читает заголовок, время и «закрыт ли» по самой свежей записи", () => {
    const all = parseIncidents(feed);
    expect(all.map((i: { title: string }) => i.title)).toEqual(["Increased build & deployment failures", "Delays in Drains", "Old outage", "Forgotten"]);
    expect(all.map((i: { resolved: boolean }) => i.resolved)).toEqual([false, true, true, false]);
    expect(all[0].text).toContain("still failing");
  });

  it("показывает незакрытое за сутки и закрытое за последние три часа", () => {
    const shown = relevantIncidents(parseIncidents(feed), NOW).map((i: { title: string }) => i.title);
    // Закрытый два дня назад и «незакрытый» трёхдневной давности — шум, а не причина.
    expect(shown).toEqual(["Increased build & deployment failures", "Delays in Drains"]);
  });

  it("пустая или чужая лента — пустой список, а не исключение", () => {
    expect(parseIncidents("<html>нет записей</html>")).toEqual([]);
    expect(relevantIncidents([{ title: "x", updated: "вчера", text: "", resolved: false }], NOW)).toEqual([]);
  });
});
