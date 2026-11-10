// scripts/showcase/cast.ts — фирма для съёмки: имя, вход и то немногое, что отличает её от
// публичного демо.
//
// Люди, лица и права — общие с публичным демо (src/lib/demo/year/team.ts, имена по умолчанию
// в `seedDemoCompany`): одна фирма на сайт, стор и кнопку «Демо». Здесь только своё:
// название, пароль для входа и временные портреты тем, у кого своего лица ещё нет.
import { DEMO_OWNER_NAME } from "../../src/lib/demo/constants";
import type { DemoCast } from "../../src/lib/demo/seed";
import { DEMO_TEAM, type DemoTeamAccount } from "../../src/lib/demo/year/team";

// SHOWCASE_SUFFIX — своя копия фирмы для параллельной работы над частями: «… acts» с
// аккаунтами `…+acts@kepwise.local`. Копии не мешают друг другу и основной фирме съёмки.
const SUFFIX = (process.env.SHOWCASE_SUFFIX ?? "").replace(/[^a-z0-9]/gi, "").toLowerCase();
const mail = (local: string) => `${local}${SUFFIX ? `+${SUFFIX}` : ""}@kepwise.local`;

/**
 * Название в шапке каждого кадра. Без слова «KEPwise»: рядом стоит логотип приложения, и
 * «KEPwise · KEPwise Kurier» читалось как сбой вёрстки. Фирма названа по владельцу — так
 * зовутся настоящие субподрядчики; имя выдуманное.
 */
export const SHOWCASE_COMPANY = `Brandt Kurier GmbH${SUFFIX ? ` ${SUFFIX}` : ""}`;
export const SHOWCASE_TIMEZONE = "Europe/Berlin";
// Читаются при загрузке модуля — из окружения процесса, не из .env.local.
export const SHOWCASE_PASSWORD = process.env.SHOWCASE_PASSWORD ?? "kepwise-showcase";

export interface ShowcaseAccount {
  email: string;
  name: string;
}

export const SHOWCASE_OWNER: ShowcaseAccount = {
  email: process.env.SHOWCASE_EMAIL ?? mail("showcase"),
  name: DEMO_OWNER_NAME,
};

/** Почта аккаунта состава в фирме съёмки. */
export const showcaseEmail = (account: DemoTeamAccount) => mail(`${account.key}.showcase`);

/** Люди с входом: те же, что в публичном демо, но с известным паролем — ими входит съёмка (чат «Online: 6»). */
export const SHOWCASE_ACCOUNTS: ShowcaseAccount[] = DEMO_TEAM.map((a) => ({ email: showcaseEmail(a), name: a.name }));

/**
 * Своё в составе одно: аккаунт «посетителя» основы достаётся диспетчеру, а не безымянному
 * «Demo Besucher» (в фирме съёмки посетителя нет).
 */
export const SHOWCASE_VISITOR = DEMO_TEAM[0];
export const SHOWCASE_CAST: DemoCast = { visitorName: SHOWCASE_VISITOR.name };

/**
 * Временные портреты тем, у кого своего лица ещё нет: имя → номер портрета randomuser.me
 * (мужские; файлы кэшируются в .screenshots/faces-fallback/, в репозиторий не идут).
 *
 * Зачем: на карте KEPgeo метка машины — это фото водителя, и с семью лицами фото было бы
 * у двух машин из двенадцати. Заказ владельца 10.11: «он выглядит с фотками сотрудников,
 * а не просто иконки госномера». Портреты подобраны с нейтральным фоном, но это НЕ лица в
 * поло KEPwise: как только владелец пришлёт свои (public/demo-assets/faces/), человек
 * переезжает в DEMO_FACES (src/lib/demo/year/team.ts) и отсюда убирается. В публичное демо
 * эти портреты не попадают — только в съёмку.
 */
export const SHOWCASE_FALLBACK_FACES: Record<string, number> = {
  "Nicolae Radu": 1,
  "Vasile Munteanu": 29,
  "Emre Yılmaz": 11,
  "Mehmet Kaya": 3,
  "Burak Demir": 43,
  "Piotr Kowalski": 22,
  "Marek Nowak": 40,
  "Tomasz Wiśniewski": 60,
  "Dmitri Sokolov": 71,
  "Sergej Volkov": 73,
  "Alexej Orlov": 83,
  "Ionuț Stan": 36,
  "Lucian Marin": 25,
};
