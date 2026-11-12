import { describe, expect, it } from "vitest";
import { resolveLocationsOpen } from "@/lib/auth/scope";
import { flexNormLink, TOURS_FLEX_PATH } from "./flex-norm-link";

const HERE = "org-here";
const DEPOT = "org-depot";

describe("flexNormLink — куда ведёт «норму меняют в „Операции → Туры“»", () => {
  it("машина своей локации — обычная ссылка на строку нормы", () => {
    expect(flexNormLink({ vehicleOrgId: HERE, hereOrgId: HERE, depotIds: [HERE, DEPOT] }))
      .toEqual({ href: "/daily/tours#flex-norm-row", elsewhere: false });
  });

  it("машина другой локации, где человек состоит, — вход в локацию с тем же путём", () => {
    const link = flexNormLink({ vehicleOrgId: DEPOT, hereOrgId: HERE, depotIds: [HERE, DEPOT] });
    expect(link.elsewhere).toBe(true);
    // Адрес разбирает сам маршрут `/locations/open`: локация — машины, путь — «Туры» с якорем.
    const url = new URL(link.href!, "https://kepwise.test");
    expect(url.pathname).toBe("/locations/open");
    expect(resolveLocationsOpen({
      depotIds: [HERE, DEPOT], observer: false, org: url.searchParams.get("org"), to: url.searchParams.get("to"), home: "/tools",
    })).toEqual({ ok: true, orgId: DEPOT, to: TOURS_FLEX_PATH });
  });

  it("машина локации, куда человеку хода нет, — без ссылки, но локацию называем", () => {
    expect(flexNormLink({ vehicleOrgId: DEPOT, hereOrgId: HERE, depotIds: [HERE] }))
      .toEqual({ href: null, elsewhere: true });
  });

  it("локация машины неизвестна — без ссылки", () => {
    expect(flexNormLink({ vehicleOrgId: null, hereOrgId: HERE, depotIds: [HERE] }))
      .toEqual({ href: null, elsewhere: false });
  });
});
