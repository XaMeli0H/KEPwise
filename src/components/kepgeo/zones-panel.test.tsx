// Панель зон (спек 2026-10-27, § 3.6, § 5.3–5.4): тип места плитками, 60 м для
// дома, мягкий исход «зона есть, тип не сохранился», подсказка у зоны без типа.
// Список зон держит экран — панель получает его пропсами и зовёт `onReload`.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import {
  HOME_RADIUS_DEFAULT_M,
  KEPGEO_ZONE_KINDS,
  ZONE_KIND_LABEL_KEY,
  ZONE_OTHER_COLOR_KEYS,
  ZONE_OTHER_ICONS,
  type KepgeoZone,
} from "@/lib/telematics/kepgeo-zones";

const createZone = vi.fn();
const updateZone = vi.fn();
const deleteZone = vi.fn();
const listZones = vi.fn();
vi.mock("@/lib/actions/kepgeo-zones", () => ({
  listZones: () => listZones(),
  createZone: (...a: unknown[]) => createZone(...a),
  updateZone: (...a: unknown[]) => updateZone(...a),
  deleteZone: (...a: unknown[]) => deleteZone(...a),
}));

const { ZonesPanel } = await import("./zones-panel");
const ru = messagesFor("ru");
const msg = ru as unknown as Record<string, string>;

const zone = (over: Partial<KepgeoZone> = {}): KepgeoZone => ({
  id: "z1",
  name: "Depot Nord",
  lat: 52.5,
  lon: 13.4,
  radiusM: 300,
  vehicleIds: [],
  kind: "depot",
  icon: null,
  color: null,
  ...over,
});

function panel(
  opts: {
    zones?: KepgeoZone[] | null;
    canEdit?: boolean;
    pickedAt?: { lat: number; lon: number; at: number } | null;
    onReload?: () => Promise<void>;
  } = {},
) {
  const onReload = opts.onReload ?? vi.fn(async () => {});
  const onOverlay = vi.fn();
  const el = (pickedAt: { lat: number; lon: number; at: number } | null = opts.pickedAt ?? null) => (
    <I18nProvider locale="ru" messages={ru}>
      <ZonesPanel
        locale="ru"
        hasEditRight
        canEdit={opts.canEdit ?? true}
        readOnly={false}
        zones={opts.zones === undefined ? [] : opts.zones}
        loadError={null}
        onReload={onReload}
        pickedAt={pickedAt}
        onOverlay={onOverlay}
        onFocusZone={() => {}}
      />
    </I18nProvider>
  );
  const r = render(el());
  return { ...r, onReload, onOverlay, rerenderPick: (p: { lat: number; lon: number; at: number }) => r.rerender(el(p)) };
}

const tile = (kind: (typeof KEPGEO_ZONE_KINDS)[number]) => screen.getByRole("button", { name: msg[ZONE_KIND_LABEL_KEY[kind]] });
const radiusInput = () => screen.getByRole("spinbutton", { name: ru.kgZoneRadius }) as HTMLInputElement;
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("KEPgeo: панель зон — тип места", () => {
  it("плитки шести типов; у новой зоны выбран «Другое»", () => {
    panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    for (const k of KEPGEO_ZONE_KINDS) expect(tile(k)).toHaveAttribute("aria-pressed", k === "other" ? "true" : "false");
    expect(screen.getByText(ru.kgZoneKind)).toBeInTheDocument();
  });

  it("выбор «Дом» при нетронутом радиусе ставит 60; после ручного радиуса — не трогает", () => {
    panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    fireEvent.click(tile("home"));
    expect(tile("home")).toHaveAttribute("aria-pressed", "true");
    expect(radiusInput().value).toBe(String(HOME_RADIUS_DEFAULT_M));

    fireEvent.click(tile("depot"));
    fireEvent.change(radiusInput(), { target: { value: "500" } });
    fireEvent.click(tile("home"));
    expect(radiusInput().value).toBe("500");
  });

  it("правка только типа зовёт updateZone с prev; примечание kgZoneKindSaved", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    const z = zone({ kind: null, name: "Hof", radiusM: 120 });
    const { onReload, onOverlay } = panel({ zones: [z] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(tile("workshop"));
    // Черновик на карте — цветом выбранного типа.
    expect(onOverlay).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ kind: "workshop" }) }));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(updateZone).toHaveBeenCalledWith(
      "z1",
      { name: "Hof", kind: "workshop", icon: null, color: null, lat: 52.5, lon: 13.4, radiusM: 120 },
      z,
    );
    expect(onReload).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(ru.kgZoneKindSaved);
  });

  it("зона провайдера с пробелом в имени и дробным радиусом: правка только типа — тоже kgZoneKindSaved", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    const z = zone({ kind: null, name: "Depot ", radiusM: 312.4 });
    panel({ zones: [z] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(tile("depot"));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(updateZone).toHaveBeenCalledWith("z1", expect.objectContaining({ name: "Depot", kind: "depot", radiusM: 312 }), z);
    expect(screen.getByRole("status")).toHaveTextContent(ru.kgZoneKindSaved);
  });

  it("правка имени — обычное «сохранено»", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    panel({ zones: [zone()] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.change(screen.getByPlaceholderText(ru.kgZoneNamePlaceholder), { target: { value: "Depot Süd" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(screen.getByRole("status")).toHaveTextContent(ru.kgZoneSaved);
  });

  it("updateZone → {kindSaved:false}: форма остаётся открытой с выбором, onReload вызван, строка kgZoneKindNotSaved; повтор одним «Сохранить»", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: false });
    const { onReload } = panel({ zones: [zone()] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(tile("parking"));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(onReload).toHaveBeenCalled();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(msg.kgZoneKindNotSaved);
    expect(status).not.toHaveTextContent(ru.kgZoneKindFailed);
    expect(status.className).toMatch(/warning/);
    // Форма не закрылась, выбранный тип на месте — второе «Сохранить» повторяет запись вида.
    expect(screen.getByRole("button", { name: ru.save })).toBeInTheDocument();
    expect(tile("parking")).toHaveAttribute("aria-pressed", "true");
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(updateZone).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: ru.save })).not.toBeInTheDocument();
  });

  it("createZone → {kindSaved:false}: зона создана, форма переоткрыта правкой с выбором, строка kgZoneKindFailed; повтор не создаёт дубль", async () => {
    createZone.mockResolvedValueOnce({ zone: zone({ id: "z9", kind: null }), kindSaved: false });
    const p = panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    fireEvent.change(screen.getByPlaceholderText(ru.kgZoneNamePlaceholder), { target: { value: "Hof" } });
    fireEvent.click(tile("home"));
    p.rerenderPick({ lat: 52.1, lon: 13.2, at: 1 });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(createZone).toHaveBeenCalledWith({ name: "Hof", kind: "home", icon: null, color: null, lat: 52.1, lon: 13.2, radiusM: HOME_RADIUS_DEFAULT_M });
    expect(p.onReload).toHaveBeenCalled();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(ru.kgZoneKindFailed);
    expect(status.className).toMatch(/warning/);
    // Зона у провайдера уже есть: форма переоткрыта правкой «z9» с выбором, и
    // повторное «Сохранить» идёт в updateZone, а не создаёт вторую зону.
    expect(screen.getByRole("button", { name: ru.save })).toBeInTheDocument();
    expect(tile("home")).toHaveAttribute("aria-pressed", "true");
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(createZone).toHaveBeenCalledTimes(1);
    expect(updateZone).toHaveBeenCalledWith("z9", expect.objectContaining({ kind: "home" }), expect.anything());
  });

  it("зона с kind null и canEdit: подсказка kgZoneKindMissing ведёт в правку; с kind 'other' подсказки нет", () => {
    panel({ zones: [zone({ kind: null }), zone({ id: "z2", name: "Rest", kind: "other" })] });
    const hints = screen.getAllByRole("button", { name: ru.kgZoneKindMissing });
    expect(hints).toHaveLength(1);
    fireEvent.click(hints[0]);
    expect(screen.getByRole("button", { name: ru.save })).toBeInTheDocument();
    expect(tile("other")).toHaveAttribute("aria-pressed", "true");
  });

  it("без права правки подсказки о типе нет", () => {
    panel({ zones: [zone({ kind: null })], canEdit: false });
    expect(screen.queryByText(ru.kgZoneKindMissing)).not.toBeInTheDocument();
  });

  it("строка списка: тип · радиус · все машины", () => {
    panel({ zones: [zone()] });
    expect(screen.getByText(`${ru.kgZoneKindDepot} · 300 m · ${ru.kgZoneAllVehicles}`)).toBeInTheDocument();
  });

  it("список не читает сам: «Повторить» зовёт onReload", async () => {
    const onReload = vi.fn(async () => {});
    render(
      <I18nProvider locale="ru" messages={ru}>
        <ZonesPanel
          locale="ru"
          hasEditRight
          canEdit
          readOnly={false}
          zones={[]}
          loadError="kgErrProvider"
          onReload={onReload}
          pickedAt={null}
          onOverlay={() => {}}
          onFocusZone={() => {}}
        />
      </I18nProvider>,
    );
    expect(listZones).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.errorBoundaryRetry) }));
    await flush();
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});

describe("KEPgeo: панель зон — значок и цвет «Другого» (278)", () => {
  const iconBtn = (name: string) => screen.getByRole("button", { name });
  const iconGroup = () => screen.queryByRole("group", { name: ru.kgZoneIcon });
  const colorGroup = () => screen.queryByRole("group", { name: ru.kgZoneColor });

  it("у «Другого» — 11 значков и 7 цветов, по умолчанию булавка и серый; ушёл с «Другого» — рядов нет", () => {
    panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    const icons = iconGroup()!.querySelectorAll("button");
    const colors = colorGroup()!.querySelectorAll("button");
    expect(icons).toHaveLength(ZONE_OTHER_ICONS.length);
    expect(colors).toHaveLength(ZONE_OTHER_COLOR_KEYS.length);
    for (const b of [...icons, ...colors]) {
      expect(b).toHaveAttribute("type", "button");
      expect(b.getAttribute("aria-label")).toBeTruthy();
      expect(b.className).toMatch(/size-11/);
    }
    expect(iconBtn(ru.kgZoneIconPin)).toHaveAttribute("aria-pressed", "true");
    expect(iconBtn(ru.kgZoneColorGrey)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(tile("depot"));
    expect(iconGroup()).toBeNull();
    expect(colorGroup()).toBeNull();
  });

  it("создание «Другого» со значком и цветом; черновик на карте — в выбранном виде", async () => {
    createZone.mockResolvedValueOnce({ zone: zone({ id: "z9", kind: "other", icon: "fuel", color: "red" }), kindSaved: true });
    const p = panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    fireEvent.change(screen.getByPlaceholderText(ru.kgZoneNamePlaceholder), { target: { value: "Aral" } });
    fireEvent.click(iconBtn(ru.kgZoneIconFuel));
    fireEvent.click(iconBtn(ru.kgZoneColorRed));
    expect(iconBtn(ru.kgZoneIconFuel)).toHaveAttribute("aria-pressed", "true");
    expect(iconBtn(ru.kgZoneIconPin)).toHaveAttribute("aria-pressed", "false");
    expect(p.onOverlay).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ kind: "other", icon: "fuel", color: "red" }) }));
    p.rerenderPick({ lat: 52.1, lon: 13.2, at: 1 });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(createZone).toHaveBeenCalledWith({ name: "Aral", kind: "other", icon: "fuel", color: "red", lat: 52.1, lon: 13.2, radiusM: 300 });
  });

  it("выбрал значок у «Другого», потом другой тип — значок и цвет не уходят", async () => {
    createZone.mockResolvedValueOnce({ zone: zone({ id: "z9" }), kindSaved: true });
    const p = panel();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    fireEvent.change(screen.getByPlaceholderText(ru.kgZoneNamePlaceholder), { target: { value: "Hof" } });
    fireEvent.click(iconBtn(ru.kgZoneIconBreak));
    fireEvent.click(tile("depot"));
    p.rerenderPick({ lat: 52.1, lon: 13.2, at: 1 });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(createZone).toHaveBeenCalledWith(expect.objectContaining({ kind: "depot", icon: null, color: null }));
  });

  it("правка «Другого» открывается с его значком и цветом; смена только цвета — «Тип сохранён»", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    const z = zone({ kind: "other", icon: "store", color: "teal", name: "Rewe" });
    panel({ zones: [z] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    expect(iconBtn(ru.kgZoneIconShop)).toHaveAttribute("aria-pressed", "true");
    expect(iconBtn(ru.kgZoneColorTeal)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(iconBtn(ru.kgZoneColorIndigo));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(updateZone).toHaveBeenCalledWith("z1", expect.objectContaining({ kind: "other", icon: "store", color: "indigo" }), z);
    expect(screen.getByRole("status")).toHaveTextContent(ru.kgZoneKindSaved);
  });

  it("правка «Другого» без значка (по умолчанию) без изменений — обычное «сохранено», не «тип»", async () => {
    updateZone.mockResolvedValueOnce({ kindSaved: true });
    panel({ zones: [zone({ kind: "other" })] });
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await flush();
    expect(screen.getByRole("status")).toHaveTextContent(ru.kgZoneSaved);
  });

  it("строка списка «Другого» — выбранным значком", () => {
    const { container } = panel({ zones: [zone({ kind: "other", icon: "flag", color: "red" })] });
    const badge = container.querySelector("li [aria-hidden] svg");
    expect(badge?.innerHTML).toContain("M4 15s1-1 4-1");
  });
});

