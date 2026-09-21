import { describe, expect, it } from "vitest";
import { damageStepDone, latestSignatures, reportReadiness } from "./accident-signatures";

const sig = (role: "driver" | "other_party", at: string, path = `${role}-${at}.png`) =>
  ({ role, signed_at: at, signature_path: path, signer_name: "" });

describe("комплект подписей", () => {
  it("переподписанная берётся последняя, а не первая", () => {
    const rows = [sig("driver", "2026-09-20T10:00:00Z", "a.png"), sig("driver", "2026-09-20T10:05:00Z", "b.png")];
    expect(latestSignatures(rows).driver?.signature_path).toBe("b.png");
  });

  it("второй стороны нет — это не ошибка", () => {
    expect(latestSignatures([sig("driver", "2026-09-20T10:00:00Z")]).other_party).toBeNull();
  });
});

describe("можно ли собирать Unfallbericht", () => {
  it("без подписи водителя — нельзя, и сказать почему", () => {
    expect(reportReadiness([])).toEqual({ ready: false, reasonKey: "accNeedDriverSignature", otherPartyMissing: true });
  });

  it("подпись водителя есть — собираем, пометив отсутствие второй стороны", () => {
    // Решение владельца 20.09 (спек § 2.4): уехавшая или отказавшаяся вторая
    // сторона не должна оставлять фирму без документа для страховой.
    expect(reportReadiness([sig("driver", "2026-09-20T10:00:00Z")])).toEqual({
      ready: true, reasonKey: null, otherPartyMissing: true,
    });
  });

  it("обе подписи — полный бланк", () => {
    const rows = [sig("driver", "2026-09-20T10:00:00Z"), sig("other_party", "2026-09-20T10:02:00Z")];
    expect(reportReadiness(rows)).toEqual({ ready: true, reasonKey: null, otherPartyMissing: false });
  });

  it("шаг «Повреждения» открыт — отказ раньше, чем про подпись: чинят по порядку потока", () => {
    const rows = [sig("driver", "2026-09-20T10:00:00Z")];
    expect(reportReadiness(rows, { linkedActs: 0, noOwnDamage: false })).toEqual({
      ready: false, reasonKey: "accNeedDamageStep", otherPartyMissing: true,
    });
    expect(reportReadiness([], { linkedActs: 0, noOwnDamage: false }).reasonKey).toBe("accNeedDamageStep");
  });

  it("шаг закрывает и акт, и явное «своих повреждений нет»", () => {
    expect(damageStepDone({ linkedActs: 1, noOwnDamage: false })).toBe(true);
    expect(damageStepDone({ linkedActs: 0, noOwnDamage: true })).toBe(true);
    expect(damageStepDone({ linkedActs: 0, noOwnDamage: false })).toBe(false);
    const rows = [sig("driver", "2026-09-20T10:00:00Z")];
    expect(reportReadiness(rows, { linkedActs: 0, noOwnDamage: true }).ready).toBe(true);
  });
});
