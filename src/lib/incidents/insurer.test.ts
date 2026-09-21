import { describe, expect, it } from "vitest";
import { suggestAccidentPolicy, type AccidentPolicyLite } from "./insurer";

const p = (over: Partial<AccidentPolicyLite>): AccidentPolicyLite => ({
  id: "p", scope: "fleet", vehicle_id: null, kind: "kfz_haftpflicht",
  status: "active", expires_on: "2027-01-01", insurer: "HUK", policy_number: "H-1", deductible: 500, ...over,
});

const TODAY = "2026-09-20";

describe("какой полис отвечает за это ДТП", () => {
  it("своя вина — Vollkasko важнее Haftpflicht", () => {
    const vk = p({ id: "vk", kind: "kfz_vollkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([hp, vk], "v1", "ours", TODAY)?.id).toBe("vk");
  });

  it("чужая вина — Haftpflicht: платит их страховая, наш Vollkasko тут ни при чём", () => {
    const vk = p({ id: "vk", kind: "kfz_vollkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([hp, vk], "v1", "third_party", TODAY)?.id).toBe("hp");
  });

  it("свой полис машины важнее флотского при том же виде", () => {
    const fleet = p({ id: "fleet", kind: "kfz_vollkasko" });
    const own = p({ id: "own", scope: "vehicle", vehicle_id: "v1", kind: "kfz_vollkasko" });
    expect(suggestAccidentPolicy([fleet, own], "v1", "ours", TODAY)?.id).toBe("own");
  });

  it("истёкший не покрывает ничего — даже нужного вида", () => {
    const dead = p({ id: "dead", kind: "kfz_vollkasko", expires_on: "2026-09-19" });
    const live = p({ id: "live", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([dead, live], "v1", "ours", TODAY)?.id).toBe("live");
  });

  it("нет kfz-полиса вовсе — null, а не «что-нибудь»", () => {
    expect(suggestAccidentPolicy([p({ kind: "cyber", scope: "company" })], "v1", "ours", TODAY)).toBeNull();
  });

  it("вина не установлена — порядок Haftpflicht → Vollkasko → Teilkasko", () => {
    // Чужая вина вероятнее своей ровно потому, что вины пока нет; и если
    // окажется наша, человек сменит полис руками — экран это разрешает.
    const tk = p({ id: "tk", kind: "kfz_teilkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([tk, hp], "v1", "unknown", TODAY)?.id).toBe("hp");
  });
});
