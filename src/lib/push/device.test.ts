import { describe, expect, it } from "vitest";
import { iosVersion, pushDeviceMode, sameServerKey, vapidKeyToBytes, type PushDeviceFacts } from "./device";

const IPHONE_17 = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPHONE_16_3 = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36";

const facts = (f: Partial<PushDeviceFacts>): PushDeviceFacts => ({
  nativeApp: false,
  desktopApp: false,
  nativePush: false,
  userAgent: ANDROID,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: "default",
  ...f,
});

describe("режим push на устройстве (§ 12.4)", () => {
  it("Android Chrome — можно включить прямо в браузере", () => {
    expect(pushDeviceMode(facts({}))).toBe("supported");
  });
  it("iPhone в Safari, не с экрана «Домой» — инструкция, не кнопка", () => {
    expect(pushDeviceMode(facts({ userAgent: IPHONE_17, hasPushManager: false }))).toBe("ios-home-screen");
    // даже если Safari вдруг отдаёт PushManager — без экрана «Домой» push на iOS не работает
    expect(pushDeviceMode(facts({ userAgent: IPHONE_17 }))).toBe("ios-home-screen");
  });
  it("iPhone с экрана «Домой», iOS 16.4+ — можно", () => {
    expect(pushDeviceMode(facts({ userAgent: IPHONE_17, standalone: true }))).toBe("supported");
  });
  it("iOS старше 16.4 — «обнови iOS»", () => {
    expect(pushDeviceMode(facts({ userAgent: IPHONE_16_3, standalone: true }))).toBe("ios-too-old");
  });
  it("отказ в системе — объясняем, где включить", () => {
    expect(pushDeviceMode(facts({ permission: "denied" }))).toBe("denied");
  });
  it("браузер без push — не поддерживается", () => {
    expect(pushDeviceMode(facts({ hasPushManager: false }))).toBe("unsupported");
  });
  it("приложение KEPwise с плагином push — native, даже на iPhone не с «Домой»", () => {
    expect(pushDeviceMode(facts({ nativeApp: true, nativePush: true, userAgent: IPHONE_17, standalone: false }))).toBe("native");
  });
  it("приложение без плагина push (старая сборка) — unsupported, не инструкция про «Домой»", () => {
    expect(pushDeviceMode(facts({ nativeApp: true, nativePush: false, userAgent: IPHONE_17 }))).toBe("unsupported");
  });
  it("в приложении Windows push не предлагается", () => {
    expect(pushDeviceMode(facts({ desktopApp: true, hasPushManager: true }))).toBe("desktop-off");
    // даже если WebView2 говорит «разрешено» — уведомлений на компьютере нет
    expect(pushDeviceMode(facts({ desktopApp: true, permission: "granted" }))).toBe("desktop-off");
  });
  it("версия iOS из user agent", () => {
    expect(iosVersion(IPHONE_17)).toBeCloseTo(17.05);
    expect(iosVersion(IPHONE_16_3)).toBeCloseTo(16.03);
    expect(iosVersion("Mozilla/5.0 (iPhone; CPU iPhone OS 16_10 like Mac OS X)")! > 16.04).toBe(true);
    expect(iosVersion(ANDROID)).toBeNull();
  });
});

describe("ключ VAPID", () => {
  it("base64url → байты и сравнение с ключом подписки", () => {
    const key = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    const bytes = vapidKeyToBytes(key);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4); // несжатая точка P-256
    expect(sameServerKey(bytes.buffer, bytes)).toBe(true);
    const other = new Uint8Array(bytes);
    other[10] ^= 1;
    expect(sameServerKey(other.buffer, bytes)).toBe(false);
    expect(sameServerKey(null, bytes)).toBe(true);
  });
});
