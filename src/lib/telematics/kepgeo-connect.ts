// Порядок «Подключить» и «Ротировать ключ» — чистая оркестровка без I/O
// (спек 2026-09-26, § 7 и решение 11): чтобы 03:00 не оставляло комнату-дубль
// или отозванный единственный ключ. Server action подставляет живой хост-клиент
// и запись в базу; тест — фальшивые.
//
// Подключение, идемпотентно:
//   1. комната по `kepwiseOrgId` в KEPgeo — есть → берём (иначе по сохранённому
//      `kepgeo_room_id`, и тогда дописываем ей `kepwiseOrgId`);
//   2. нет — создать, СРАЗУ записать `organizations.kepgeo_room_id`;
//   3. ключ нужен, если комната новая или в секрете фирмы ключа KEPgeo нет:
//      выпустить → записать секрет → не записался → отозвать только что
//      выпущенный (ключ, которого нет ни у кого, — мусор в KEPgeo);
//   4. флаг и подключение ставит вызывающий.
// Ключ выдаётся только комнате, связанной с фирмой в обе стороны (атрибут
// комнаты и `kepgeo_room_id`); две разные комнаты по двум сторонам — отказ
// `kgHostRoomMismatch`, чужой атрибут — `kgHostOrgTaken` (/qa 26.09, U1).
//
// Ротация: выпустить новый → записать → только потом отозвать старые. Обратный
// порядок при упавшей записи оставил бы фирму без единого ключа.
import { KepgeoHostError, type HostRoom } from "./kepgeo-host";

export interface ConnectHost {
  listRooms(): Promise<HostRoom[]>;
  createRoom(input: {
    name: string;
    contact?: string | null;
    kepwiseOrgId: string;
    deviceLimit: number;
    userLimit: number;
  }): Promise<HostRoom>;
  updateRoom(roomId: number, patch: { kepwiseOrgId?: string | null; name?: string }): Promise<HostRoom>;
  issueKey(roomId: number, name: string): Promise<{ id: number | string; key: string }>;
  revokeKey(roomId: number, keyId: number | string): Promise<void>;
}

export interface ConnectStore {
  /** `organizations.kepgeo_room_id` сейчас. */
  roomId: number | null;
  /** В секрете фирмы уже лежит ключ KEPgeo (не старый логин Reveal). */
  hasKey: boolean;
  saveRoomId(roomId: number): Promise<void>;
  /** Бросает при неудаче — тогда выпущенный ключ отзывается. */
  saveKey(key: string): Promise<void>;
}

export interface ConnectOrg {
  id: string;
  name: string;
  contact?: string | null;
  deviceLimit: number;
  userLimit: number;
}

export interface ConnectResult {
  room: HostRoom;
  roomCreated: boolean;
  keyIssued: boolean;
  /** Прежнее имя комнаты, если подключение её переименовало (U2) — в журнал, чтобы «Отвязать» вернуло. */
  renamedFrom: string | null;
}

/** Комната этой фирмы среди всех: по атрибуту `kepwiseOrgId`, иначе по сохранённому id. */
export function findOrgRoom(rooms: HostRoom[], orgId: string, storedRoomId: number | null): HostRoom | null {
  return rooms.find((r) => r.kepwiseOrgId === orgId) ?? (storedRoomId ? rooms.find((r) => r.id === storedRoomId) ?? null : null);
}

/**
 * Комната, которой можно выдать ключ этой фирмы (защита от чужой комнаты, /qa
 * 26.09, U1): найдена `findOrgRoom`, но если в базе у фирмы записана ДРУГАЯ
 * существующая комната — связи расходятся, ключ не выдаём ни в одну
 * (`kgHostRoomMismatch`): какая из двух верная, решает человек «Отвязать».
 * Устаревший `kepgeo_room_id` (комнаты больше нет) расхождением не считается.
 * Атрибут комнаты другой фирмы — `kgHostOrgTaken`.
 */
export function ownRoomOrThrow(rooms: HostRoom[], orgId: string, storedRoomId: number | null): HostRoom | null {
  const room = findOrgRoom(rooms, orgId, storedRoomId);
  if (!room) return null;
  if (room.kepwiseOrgId && room.kepwiseOrgId !== orgId) throw new KepgeoHostError("kgHostOrgTaken", 409, "org-taken");
  if (storedRoomId && room.id !== storedRoomId && rooms.some((r) => r.id === storedRoomId)) {
    throw new KepgeoHostError("kgHostRoomMismatch", 409, "room-mismatch");
  }
  return room;
}

/**
 * Ключ выдаётся только комнате, связанной с фирмой В ОБЕ СТОРОНЫ: атрибут
 * комнаты — эта фирма, и в базе у фирмы — эта комната. Последняя проверка
 * перед `issueKey` в подключении и ротации.
 */
export function assertLinkedBothWays(room: Pick<HostRoom, "id" | "kepwiseOrgId">, orgId: string, storedRoomId: number | null): void {
  if (room.kepwiseOrgId !== orgId || storedRoomId !== room.id) {
    throw new KepgeoHostError("kgHostRoomMismatch", 409, "room-mismatch");
  }
}

/**
 * Имя комнаты = имя фирмы, к которой она подключена (решение владельца 28.09):
 * в кабинете и в журнале Telematic комната читается по фирме, а не «#5 Test».
 * Новое имя, если комнату надо переименовать; null — уже совпадает или имени
 * у фирмы нет (пустым именем комнату не затираем).
 */
export function roomNamePatch(room: Pick<HostRoom, "name">, orgName: string): string | null {
  const want = orgName.trim();
  if (!want) return null;
  return room.name.trim() === want ? null : want;
}

/**
 * Прежнее имя комнаты — в строке журнала платформы (U2, /qa 28.09). Привязка к не
 * той фирме переименовывала комнату, и «Отвязать» имя не возвращал: комната пилота
 * оставалась подписанной чужой фирмой. Журнал хранит имя независимо от фирмы и
 * переживает отвязку; формат — `room <id> · was <JSON>`, чтобы имя с любыми
 * символами читалось обратно без догадок.
 */
export function roomLogReason(roomId: number, extra: string, renamedFrom: string | null): string {
  return `room ${roomId}${extra}${renamedFrom !== null ? ` · was ${JSON.stringify(renamedFrom)}` : ""}`;
}

/** Прежнее имя из строки журнала (`roomLogReason`); нет пометки или она битая — null. */
export function parseRenamedFrom(reason: string | null | undefined): string | null {
  const m = /· was ("(?:[^"\\]|\\.)*")$/.exec(reason ?? "");
  if (!m) return null;
  try {
    const v = JSON.parse(m[1]);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Какое имя вернуть комнате при «Отвязать»: прежнее, если комната всё ещё
 * называется именем фирмы (её не переименовали руками после привязки) и прежнее
 * имя непустое и другое. Иначе — ничего не трогаем.
 */
export function restoreNameOnUnlink(room: Pick<HostRoom, "name">, orgName: string, renamedFrom: string | null): string | null {
  if (!renamedFrom || !renamedFrom.trim()) return null;
  if (room.name.trim() !== orgName.trim()) return null;
  return renamedFrom === room.name ? null : renamedFrom;
}

/** Имя ключа в KEPgeo — видно в списке ключей комнаты, чтобы отличать ротации. */
export function keyName(now: Date = new Date()): string {
  return `kepwise ${now.toISOString().slice(0, 16).replace("T", " ")}`;
}

export async function connectRoom(host: ConnectHost, store: ConnectStore, org: ConnectOrg, now: Date = new Date()): Promise<ConnectResult> {
  const rooms = await host.listRooms();
  // Сохранённая комната другой фирмы или две разные комнаты по двум сторонам
  // связи — сшивать нельзя (`ownRoomOrThrow`).
  let room = ownRoomOrThrow(rooms, org.id, store.roomId);
  let roomCreated = false;
  let renamedFrom: string | null = null;
  if (room) {
    // Комната пилота, заведённая руками до этого экрана: дописываем связку,
    // чтобы обе стороны могли проверить друг друга (спек, решение 4). Имя —
    // имя фирмы (28.09); обе правки — одним PUT.
    const patch: { kepwiseOrgId?: string; name?: string } = {};
    if (!room.kepwiseOrgId) patch.kepwiseOrgId = org.id;
    const name = roomNamePatch(room, org.name);
    if (name) {
      patch.name = name;
      renamedFrom = room.name;
    }
    if (patch.kepwiseOrgId !== undefined || patch.name !== undefined) room = await host.updateRoom(room.id, patch);
  }
  if (!room) {
    room = await host.createRoom({
      name: org.name,
      contact: org.contact ?? "",
      kepwiseOrgId: org.id,
      deviceLimit: org.deviceLimit,
      userLimit: org.userLimit,
    });
    roomCreated = true;
  }
  if (store.roomId !== room.id) await store.saveRoomId(room.id);
  const savedRoomId = room.id;

  let keyIssued = false;
  if (roomCreated || !store.hasKey) {
    // Защита в глубину (U1): ключ `/v1` — только комнате, связанной с фирмой в обе стороны.
    assertLinkedBothWays(room, org.id, savedRoomId);
    const issued = await host.issueKey(room.id, keyName(now));
    try {
      await store.saveKey(issued.key);
    } catch (e) {
      // Секрет не записался — ключ никому не достался: отзываем сразу, иначе в
      // KEPgeo копится ключ, которым никто не владеет. Отказ отзыва не важнее
      // исходной ошибки — её и отдаём.
      await host.revokeKey(room.id, issued.id).catch(() => {});
      throw e;
    }
    keyIssued = true;
  }
  return { room, roomCreated, keyIssued, renamedFrom };
}

export interface RotateResult {
  newKeyId: number | string;
  revoked: number;
  /** Старые ключи, которые отозвать не удалось (остались живыми — сказать человеку). */
  revokeFailed: number;
}

export async function rotateKey(
  host: Pick<ConnectHost, "issueKey" | "revokeKey">,
  store: Pick<ConnectStore, "saveKey">,
  room: Pick<HostRoom, "id" | "keys">,
  now: Date = new Date(),
): Promise<RotateResult> {
  const issued = await host.issueKey(room.id, keyName(now));
  try {
    await store.saveKey(issued.key);
  } catch (e) {
    await host.revokeKey(room.id, issued.id).catch(() => {});
    throw e;
  }
  let revoked = 0;
  let revokeFailed = 0;
  for (const k of room.keys) {
    if (String(k.id) === String(issued.id)) continue;
    try {
      await host.revokeKey(room.id, k.id);
      revoked++;
    } catch {
      revokeFailed++;
    }
  }
  return { newKeyId: issued.id, revoked, revokeFailed };
}
