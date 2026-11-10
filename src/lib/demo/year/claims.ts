// src/lib/demo/year/claims.ts — часть «год работы»: Reklamationen и Warenschaden.
//
// Зачем: основа сеет 12 жалоб и 2 требования — раздел выглядит как «тут нечего вести». Показываем
// то, что видит фирма после года: ~70 жалоб за 12 месяцев по 12 турам (почти всё решено, свежие
// в работе, одна просрочена), ~14 требований Warenschaden во всех статусах и с долями, итоги
// месяцев, файлы и историю изменений.
//
// Раздел принадлежит части ЦЕЛИКОМ: перед вставкой она убирает ВСЕ жалобы, требования, итоги
// месяцев, записи журнала `audit_log` (complaint / warenschaden) и файлы `<org>/complaints|warenschaden/`
// организации — в том числе то, что положила основа. Поэтому повторный запуск безопасен, а
// основа не спорит с частью (номера посылок основы были «KEP-…», у части — настоящие 12 цифр).
//
// Обходы, о которых надо помнить:
//  * `complaint_comments` / `warenschaden_comments`: триггер ставит `created_at := now()` и не
//    даёт его менять — ленту комментариев пишем только у свежих карточек, чтобы «сегодня» не
//    стояло у жалобы полугодовой давности.
//  * Статус жалобы теперь один (`status`, миграция 257); `client_status` / `internal_status` —
//    наследие, их выводит триггер из `status`; `client_status` задаём согласованно сами.
//  * Роль service_role триггеры статусов Warenschaden пропускают, поэтому легальность
//    переходов и долей держим сами (суммы долей = сумма требования, «потеряно» без долей нельзя).
//  * Файлы — только картинки: настоящие UHB/Paketdaten — PDF, но PDF-образцов в демо нет;
//    для бумаги берём `stock/inv-paper.jpg`, для вида повреждения — `stock/parcel-*.jpg`.
import { endOfDayIn } from "@/lib/complaints/deadline";
import { addWorkingDays } from "@/lib/scheduling/working-days";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { insertRows, must, type YearCtx, type YearPartSummary } from "./context";
import { zonedInstant } from "./time";

type Row = Record<string, unknown>;
const NO_HOLIDAYS: ReadonlyMap<string, unknown> = new Map();

const MONTH_NAMES_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

type Kind =
  | "information" | "not_received" | "wrong_delivery" | "ase_place" | "parcelshop"
  | "not_delivered" | "redirect_ignored" | "pickup" | "damage" | "other";
type Status = "open" | "waiting_client" | "resolved" | "lost" | "no_consequence" | "archived";

const KIND_WEIGHTS: [Kind, number][] = [
  ["not_received", 22], ["damage", 18], ["wrong_delivery", 8], ["ase_place", 5], ["parcelshop", 4],
  ["not_delivered", 8], ["redirect_ignored", 4], ["pickup", 3], ["information", 3], ["other", 5],
];

const DESCRIPTIONS: Record<Kind, string[]> = {
  not_received: [
    "Kunde meldet: Paket nicht angekommen. Laut Scan zugestellt, Ablageort unklar.",
    "Empfänger sagt, es wurde nichts abgegeben. Fahrer erinnert sich an Übergabe an Nachbarn.",
    "Zustellung laut Scanner 11:40 beim Nachbarn, Nachbar bestreitet das. Fahrer nochmal befragt.",
    "Paket als zugestellt gescannt, Kunde war nach eigener Aussage im Urlaub. Ablagegenehmigung liegt vor.",
    "Kunde wartet seit drei Tagen, Sendung zeigt Zustellung. Geo-Position passt zur Adresse.",
    "Mehrfamilienhaus, Paket laut Fahrer an die Hausverwaltung übergeben. Rückfrage läuft.",
    "Reklamation vom Absender: Empfänger gibt an, nie etwas erhalten zu haben.",
  ],
  damage: [
    "Karton an der Ecke eingedrückt, Inhalt laut Kunde defekt. Fotos vom Kunden liegen vor.",
    "Paket nass angekommen, Karton aufgeweicht. Fahrer sagt: war schon beim Laden feucht.",
    "Verpackung aufgerissen, Inhalt vollständig. Kunde hat die Annahme verweigert.",
    "Glas im Paket gebrochen, Hinweis „Zerbrechlich“ fehlte auf dem Karton.",
    "Sendung beim Entladen im Depot gestürzt, Etikett beschädigt. Rücksprache mit dem Depotleiter.",
    "Gehäuse eines Monitors beschädigt, Kunde schickt Fotos. Verpackung war nicht versandgeeignet.",
  ],
  wrong_delivery: [
    "Paket an falsche Hausnummer geliefert (14 statt 41). Nachbar hat es zurückgebracht.",
    "Im falschen Stockwerk abgegeben, Empfänger hat es nach zwei Tagen gefunden.",
    "Namensschilder ähnlich, Paket beim anderen Empfänger im Haus gelandet. Rückholung am Folgetag.",
  ],
  ase_place: [
    "Paket laut Abstellgenehmigung vor der Garage abgelegt, Kunde sagt: nie genehmigt.",
    "Ablageort „Carport“ laut Genehmigung — dort nicht auffindbar. Foto des Fahrers fehlt.",
    "Abstellort Hinterhof; Hausverwaltung bestätigt die Genehmigung nicht.",
  ],
  parcelshop: [
    "Paket im Paketshop abgegeben, Shop bestreitet die Übernahme. Quittung angefragt.",
    "Shop meldet, die Sendung sei nicht eingegangen. Scan beim Shop um 15:12 vorhanden.",
  ],
  not_delivered: [
    "Zustellung am Vortag nicht versucht, Tour wurde kurzfristig umverteilt.",
    "Sendung zwei Tage verspätet, Kunde hat seinen Termin verpasst. Tour war überladen.",
    "Zustellversuch ohne Klingeln gescannt, Kunde war zuhause. Fahrer angesprochen.",
    "Paket blieb im Fahrzeug liegen und wurde erst am Folgetag zugestellt.",
  ],
  redirect_ignored: [
    "Umleitungswunsch des Empfängers (Wunschnachbar) nicht beachtet. Paket am Ursprungsort abgegeben.",
    "Wunschtermin lag auf Freitag, Zustellung bereits Mittwoch.",
  ],
  pickup: [
    "Abholung nicht erfolgt, Kunde hat das Paket bis 16 Uhr bereitgehalten. Abholauftrag verfiel.",
    "Retoure beim Absender nicht abgeholt, zweiter Anlauf am nächsten Tag.",
  ],
  information: [
    "Rückfrage zum Sendungsstatus, keine Beschwerde. Auskunft erteilt.",
    "Auftraggeber bittet um Stellungnahme zum Zustellfoto. Nur zur Information.",
  ],
  other: [
    "Beschwerde über das Parken in der Einfahrt, Kunde fühlte sich behindert.",
    "Klingelschild falsch gelesen, Kunde wurde dreimal geklingelt.",
    "Kunde beschwert sich über den Ton am Telefon. Fahrer hat das Gespräch bestätigt.",
    "Sendung beim Nachbarn abgegeben, Benachrichtigungskarte fehlte.",
  ],
};

const RESOLVED_TAIL: Record<Kind, string> = {
  not_received: " Geklärt: Kundenunterschrift liegt vor.",
  damage: " Erledigt: Auftraggeber hat den Schaden übernommen.",
  wrong_delivery: " Paket ist beim richtigen Empfänger, Unterschrift liegt vor.",
  ase_place: " Genehmigung lag vor, Foto nachgereicht.",
  parcelshop: " Shop hat die Übernahme bestätigt.",
  not_delivered: " Stellungnahme abgegeben, Auftraggeber hat zugestimmt.",
  redirect_ignored: " Stellungnahme abgegeben, kein Folgeschaden.",
  pickup: " Abholung nachgeholt, Kunde zufrieden.",
  information: " Auskunft erteilt.",
  other: " Mit dem Kunden gesprochen, erledigt.",
};

const CATEGORY: Record<Kind, string> = {
  information: "Information",
  not_received: "Zustellung",
  wrong_delivery: "Zustellung",
  ase_place: "Ablageort",
  parcelshop: "Paketshop",
  not_delivered: "Zustellung",
  redirect_ignored: "Zustellung",
  pickup: "Abholung",
  damage: "Beschädigung",
  other: "Sonstiges",
};
const REASON: Record<Kind, string> = {
  information: "Rückfrage zum Sendungsstatus",
  not_received: "Kunde gibt an, Paket nicht erhalten zu haben",
  wrong_delivery: "Paket an falsche Adresse zugestellt",
  ase_place: "Ablageort entspricht nicht der Genehmigung",
  parcelshop: "Paketshop bestreitet Übernahme",
  not_delivered: "Zustellung nicht oder verspätet erfolgt",
  redirect_ignored: "Umleitung nicht berücksichtigt",
  pickup: "Abholung nicht erfolgt",
  damage: "Sendung beschädigt zugestellt",
  other: "Beschwerde über den Fahrer",
};
const DELIVERED_INFO = [
  "Zugestellt — Ablageort: Hauseingang",
  "Zugestellt — Nachbar (Name auf dem Scan unleserlich)",
  "Zugestellt — Ablageort: Garage",
  "Zugestellt — persönlich übergeben",
  "Zugestellt — Hausverwaltung",
  "Zugestellt — Paketshop",
];
const ADDRESSES = [
  "Müllerstr. 45, 13349 Berlin", "Heerstr. 212, 13595 Berlin", "Brunsbütteler Damm 86, 13581 Berlin",
  "Schönwalder Allee 17, 13587 Berlin", "Seegefelder Str. 33, 13597 Berlin", "Falkenseer Chaussee 120, 13589 Berlin",
  "Pichelsdorfer Str. 71, 13595 Berlin", "Wilhelmstr. 9, 13593 Berlin", "Gartenfelder Str. 44, 13599 Berlin",
  "Klosterstr. 28, 13581 Berlin", "Spandauer Damm 150, 14059 Berlin", "Reimerweg 5, 13629 Berlin",
];
const LOCATIONS = ["Depot Berlin-Spandau", "Hub Berlin-Brandenburg", "Zustellbezirk Spandau", "Zustellbezirk Charlottenburg"];

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
/** Если дата выпала на выходной — предыдущая пятница: жалобы и ответы пишут в рабочие дни. */
function rollBack(iso: string): string {
  let d = iso;
  while (isWeekend(d)) d = addDaysIso(d, -1);
  return d;
}
function rollForward(iso: string): string {
  let d = iso;
  while (isWeekend(d)) d = addDaysIso(d, 1);
  return d;
}
const deDate = (iso: string, hhmm: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)} ${hhmm}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

interface Cmp {
  id: string;
  label: string;
  kind: Kind;
  status: Status;
  occurred: string; // дата поступления
  dueDate: string | null; // день срока (до конца дня)
  dueFromDocument: boolean;
  dueLegacy: boolean;
  answered: string | null; // «ответ дан» — день
  closed: string | null; // день закрытия
  reopen: boolean;
  code: string; // табельный номер водителя
  tour: string; // T1…T12
  value: number;
  text: string;
  photos: number;
  recorder: "K" | "O" | "T";
  withDoc: boolean;
  parcel: string;
  extraParcels: string[];
  driverSource: string;
  byReceivedDate: boolean;
  clientRejected: boolean;
}

export async function seedYearClaims(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId: org } = ctx;
  const tz = ctx.timezone;
  const at = (iso: string, hhmm: string) => ctx.past(zonedInstant(iso, hhmm, tz));
  const userK = ctx.userByName.get("Katharina Beck") ?? ctx.ownerUserId;
  const userO = ctx.userByName.get("Olena Kravets") ?? ctx.ownerUserId;
  const userT = ctx.ownerUserId;
  const recorderId = (r: "K" | "O" | "T") => (r === "K" ? userK : r === "O" ? userO : userT);

  // ── 1. Убираем прежнее (в т. ч. основу) ──
  await must(admin.from("warenschaden_claims").delete().eq("organization_id", org).select("id"), "ws clear");
  await must(admin.from("warenschaden_months").delete().eq("organization_id", org).select("id"), "ws months clear");
  await must(admin.from("complaints").delete().eq("organization_id", org).select("id"), "complaints clear");
  await must(
    admin.from("audit_log").delete().eq("organization_id", org).in("entity_type", ["complaint", "warenschaden"]).select("id"),
    "audit clear",
  );
  for (const folder of ["complaints", "warenschaden"]) {
    const { data: old } = await admin.storage.from("documents").list(`${org}/${folder}`, { limit: 1000 });
    if (old?.length) await admin.storage.from("documents").remove(old.map((o) => `${org}/${folder}/${o.name}`));
  }

  // ── 2. Справочники: туры, водители, машины ──
  const tours = (await must(admin.from("tours").select("id, tour_number").eq("organization_id", org).limit(100), "tours")) as {
    id: string;
    tour_number: string;
  }[];
  const tourId = new Map(tours.map((t) => [t.tour_number, t.id]));
  const codeOfTour = (n: number) => `F-${String(n).padStart(2, "0")}`;
  const plateOf = (empId: string) => ctx.fleet.find((v) => v.assigned_employee_id === empId)?.plate_number ?? "";

  // ── 3. Файлы (картинки): загрузка → пути ──
  const photoAssets = ["stock/parcel-torn.jpg", "stock/parcel-crushed.jpg"];
  const photoBuf = await Promise.all(photoAssets.map((k) => ctx.asset(k)));
  const paperBuf = await ctx.asset("stock/inv-paper.jpg");
  const wetBuf = await ctx.asset("scenes/parcel-wet.jpg");
  const upload = async (folder: string, name: string, buf: Buffer | null): Promise<string | null> => {
    if (!buf) return null;
    const path = `${org}/${folder}/${name}.jpg`;
    const { error } = await admin.storage.from("documents").upload(path, buf, { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`demo year claims — upload ${path}: ${error.message}`);
    return path;
  };

  // ── 4. Жалобы: свежие вручную, остальное — генератором ──
  const wd = (n: number) => rollBack(ctx.D(n));
  const wdForward = (n: number) => rollForward(ctx.D(n));
  const back3 = (due: string) => {
    let d = due;
    let left = 3;
    while (left > 0) {
      d = addDaysIso(d, -1);
      if (!isWeekend(d)) left -= 1;
    }
    return d;
  };
  const usedParcels = new Set<string>();
  const parcelNo = (label: string) => {
    const r = ctx.rand(`claims:parcel:${label}`);
    let n: string;
    do n = `6084${String(10_000_000 + Math.floor(r() * 89_000_000))}`;
    while (usedParcels.has(n));
    usedParcels.add(n);
    return n;
  };

  const cmps: Cmp[] = [];
  const base = (label: string, over: Partial<Cmp> & Pick<Cmp, "kind" | "status" | "occurred" | "tour" | "text">): Cmp => ({
    id: ctx.id(`claims:complaint:${label}`),
    label,
    dueDate: null,
    dueFromDocument: false,
    dueLegacy: false,
    answered: null,
    closed: null,
    reopen: false,
    code: codeOfTour(Number(over.tour.slice(1))),
    value: 0,
    photos: 0,
    recorder: "K",
    withDoc: true,
    parcel: parcelNo(label),
    extraParcels: [],
    driverSource: "plan",
    byReceivedDate: false,
    clientRejected: false,
    ...over,
  });

  // Свежие, вручную: срок сегодня/завтра/просрочен, ответы за последние дни, потери, закрытые на днях.
  const dueTo = (due: string) => ({ dueDate: due, occurred: back3(due) });
  cmps.push(
    base("h-overdue", {
      kind: "not_received", status: "open", tour: "T4", ...dueTo(wd(-2)), value: 64, recorder: "K",
      text: "Auftraggeber fragt zum zweiten Mal nach. Stellungnahme mit Zustellfoto fehlt noch, Fahrer muss noch schreiben.",
    }),
    base("h-today", {
      kind: "damage", status: "open", tour: "T8", ...dueTo(wdForward(0)), dueFromDocument: true, value: 85, photos: 2,
      text: "Karton an der Seite eingedrückt, Kunde schickt Fotos. Frist steht auf dem Task Report, Antwort heute raus.",
    }),
    base("h-tomorrow", {
      kind: "wrong_delivery", status: "open", tour: "T2", ...dueTo(wdForward(1)), extraParcels: [parcelNo("h-tomorrow-2")],
      text: "Zwei Pakete an Hausnummer 62 statt 26 abgegeben. Nachbar hat eins zurückgebracht, das zweite fehlt noch.",
    }),
    base("h-in2", {
      kind: "not_delivered", status: "open", tour: "T11", ...dueTo(wdForward(2)), recorder: "O",
      text: "Zustellung zwei Tage verspätet, Kunde hat Ersatz gekauft. Tour war überladen, Stellungnahme folgt.",
    }),
    base("h-new", {
      kind: "not_received", status: "open", tour: "T6", occurred: wd(0), dueDate: addWorkingDays(wd(0), 3, NO_HOLIDAYS), value: 119,
      text: "Heute eingegangen: Kunde meldet Paket nicht erhalten, Scan sagt zugestellt 10:42. Fahrer wird befragt.",
      driverSource: "regular_current", byReceivedDate: true,
    }),
    base("h-info", {
      kind: "information", status: "open", tour: "T3", occurred: wd(-1), withDoc: false,
      text: "Auftraggeber fragt nach dem Zustellfoto zu einer Sendung vom Vormonat. Reine Auskunft, keine Frist.",
    }),
    base("h-legacy", {
      kind: "other", status: "open", tour: "T10", occurred: wd(-40), dueLegacy: true, withDoc: false, recorder: "T",
      text: "Alter Eintrag aus der Excel-Liste, Frist nicht bekannt. Bitte klären, ob der Fall noch offen ist.",
    }),
    base("w-1", {
      kind: "damage", status: "waiting_client", tour: "T1", occurred: wd(-3), answered: wd(-1), value: 45, photos: 1,
      text: "Verpackung aufgerissen, Inhalt vollständig. Stellungnahme mit Fotos an den Auftraggeber geschickt.",
    }),
    base("w-2", {
      kind: "not_received", status: "waiting_client", tour: "T5", occurred: wd(-5), answered: wd(-2), value: 89, extraParcels: [parcelNo("w-2-2")],
      text: "Zwei Pakete, beide laut Scan an Nachbarn. Nachbarn bestätigen die Übergabe, Antwort ist raus.",
    }),
    base("w-3", {
      kind: "parcelshop", status: "waiting_client", tour: "T7", occurred: wd(-6), answered: wd(-3), recorder: "O",
      text: "Paketshop bestreitet die Übernahme. Quittung vom Shop angefordert und mit der Antwort mitgeschickt.",
    }),
    base("w-5", {
      kind: "wrong_delivery", status: "waiting_client", tour: "T9", occurred: wd(-9), answered: wd(-5),
      text: "Paket bei falschem Empfänger im Haus gelandet, Rückholung am Folgetag. Wir warten auf die Freigabe.",
    }),
    base("w-9", {
      kind: "other", status: "waiting_client", tour: "T12", occurred: wd(-14), answered: wd(-9), withDoc: false,
      text: "Beschwerde über den Ton am Telefon. Gespräch mit dem Fahrer geführt, schriftliche Stellungnahme abgegeben.",
    }),
    base("l-recent", {
      kind: "not_received", status: "lost", tour: "T6", occurred: wd(-9), answered: wd(-7), closed: wd(-4), value: 119, code: "F-06",
      text: "Paket nicht wiedergefunden, Depot und Fahrzeug durchsucht. Auftraggeber meldet Verlust, Warenschaden wird erwartet.",
    }),
    base("l-20", {
      kind: "not_received", status: "lost", tour: "T9", occurred: wd(-27), answered: wd(-25), closed: wd(-20), value: 76, code: "F-09",
      text: "Sendung seit der Ladung im Depot verschwunden, Suche ohne Ergebnis. Als verloren geschlossen.",
    }),
    base("r-2", {
      kind: "damage", status: "resolved", tour: "T3", occurred: wd(-8), answered: wd(-6), closed: wd(-2), value: 35, photos: 1,
      text: "Nasser Karton nach Regen, Inhalt trocken. Auftraggeber hat den Fall ohne Abzug geschlossen.",
    }),
    base("r-5", {
      kind: "ase_place", status: "resolved", tour: "T10", occurred: wd(-12), answered: wd(-10), closed: wd(-5), recorder: "O",
      text: "Abstellgenehmigung lag vor, Foto vom Ablageort nachgereicht. Kunde hatte das Paket selbst reingeholt.",
    }),
    base("r-8", {
      kind: "not_delivered", status: "resolved", tour: "T1", occurred: wd(-14), answered: wd(-12), closed: wd(-8),
      text: "Zustellversuch zu spät am Tag, Kunde nicht angetroffen. Stellungnahme akzeptiert.",
    }),
  );

  // Исторические: ~4 в месяц, возраст растёт с индексом.
  const N = 56;
  const pick = <T,>(r: () => number, items: T[]) => items[Math.floor(r() * items.length) % items.length];
  const lostIdx = new Set([3, 13, 23, 33, 43, 53]);
  const noConseqIdx = new Set([8, 27, 38, 49]);
  const archivedIdx = new Set([47, 52]);
  const waitingIdx = new Set([2, 5]);
  const totalWeight = KIND_WEIGHTS.reduce((s, [, w]) => s + w, 0);
  for (let i = 0; i < N; i++) {
    const r = ctx.rand(`claims:gen:${i}`);
    const age = 14 + Math.round(i * 6.2 + r() * 4);
    const occurred = rollBack(ctx.D(-age));
    let kind: Kind = "other";
    let roll = r() * totalWeight;
    for (const [k, w] of KIND_WEIGHTS) {
      roll -= w;
      if (roll <= 0) {
        kind = k;
        break;
      }
    }
    let status: Status = "resolved";
    if (lostIdx.has(i)) {
      status = "lost";
      kind = "not_received";
    } else if (noConseqIdx.has(i)) status = "no_consequence";
    else if (archivedIdx.has(i)) status = "archived";
    else if (waitingIdx.has(i)) status = "waiting_client";
    if (kind === "information" && status !== "resolved") kind = "not_delivered";

    const tourN = 1 + Math.floor(r() * 12);
    const hasValue = kind === "damage" || status === "lost" || (kind === "not_received" && r() < 0.5);
    const value = hasValue ? Math.round((18 + r() * 190) / 0.5) * 0.5 : 0;
    const due = kind === "information" ? null : addWorkingDays(occurred, 3, NO_HOLIDAYS);
    // В срок отвечаем в 92% случаев: 1–3 р.д. после поступления; редко — 4–5.
    const late = r() > 0.92;
    const answerWd = late ? 4 + Math.floor(r() * 2) : 1 + Math.floor(r() * 3);
    const answered = kind === "information" ? null : addWorkingDays(occurred, answerWd, NO_HOLIDAYS);
    let closed: string | null = null;
    // «open» в этом цикле не бывает: открытые рекламации заводятся отдельным списком ниже.
    if (status !== "waiting_client") {
      closed = rollBack(addDaysIso(answered ?? occurred, status === "lost" ? 4 + Math.floor(r() * 4) : 3 + Math.floor(r() * 10)));
      if (closed >= ctx.D(-2)) closed = rollBack(ctx.D(-3));
    }
    const text = pick(r, DESCRIPTIONS[kind]);
    const flexRoll = r();
    const code = flexRoll < 0.12 ? pick(r, ["F-13", "F-14", "F-15"]) : codeOfTour(tourN);
    const srcRoll = r();
    const driverSource = code.startsWith("F-1") && Number(code.slice(2)) >= 13
      ? "flex_help"
      : srcRoll < 0.72 ? "plan" : srcRoll < 0.86 ? "regular_logged" : srcRoll < 0.94 ? "client_name" : "manual";
    const checkCase = i % 23 === 7;
    cmps.push(
      base(`g-${i}`, {
        kind, status, occurred, tour: `T${tourN}`, code, value, text,
        dueDate: due, answered, closed, reopen: status === "resolved" && i % 17 === 5,
        photos: kind === "damage" ? (r() < 0.85 ? (r() < 0.25 ? 2 : 1) : 0) : 0,
        recorder: r() < 0.7 ? "K" : r() < 0.5 ? "O" : "T",
        withDoc: r() < 0.7, dueFromDocument: r() < 0.25,
        driverSource: checkCase ? "regular_current" : driverSource,
        byReceivedDate: checkCase,
        clientRejected: status === "resolved" && i % 11 === 4,
        extraParcels: kind === "not_received" && i % 9 === 1 ? [parcelNo(`g-${i}-2`)] : [],
      }),
    );
  }

  // ── 5. Строки жалоб + файлы ──
  const complaintRows: Row[] = [];
  const parcelRows: Row[] = [];
  const auditRows: Row[] = [];
  const photoByCmp = new Map<string, string[]>();
  const auditId = (label: string, n: number) => ctx.id(`claims:audit:${label}:${n}`);
  const complaintEvent = (c: Cmp, n: number, whenIso: string, actor: string, payload: Row) =>
    auditRows.push({
      id: auditId(c.id, n),
      organization_id: org,
      entity_type: "complaint",
      entity_id: c.id,
      action: "complaint_status_changed",
      actor_id: actor,
      payload,
      created_at: whenIso,
    });
  const taskStatusOf: Record<Status, string> = {
    open: "Offen", waiting_client: "Stellungnahme abgegeben", resolved: "Abgeschlossen",
    lost: "Abgeschlossen — Verlust", no_consequence: "Abgeschlossen", archived: "Abgeschlossen",
  };
  const clientStatusOf = (c: Cmp): string => {
    if (c.status === "open") return "open";
    if (c.status === "waiting_client") return "submitted";
    if (c.status === "resolved" && c.clientRejected) return "rejected";
    return "accepted";
  };
  let taskSeq = 0;
  let photoCount = 0;

  for (const [idx, c] of cmps.entries()) {
    const r = ctx.rand(`claims:row:${c.label}`);
    const driver = ctx.employee(c.code);
    const plate = plateOf(driver.id);
    const recorded = c.recorder;
    const recordedAt = at(c.occurred, `${String(8 + Math.floor(r() * 8)).padStart(2, "0")}:${String(Math.floor(r() * 60)).padStart(2, "0")}`);
    const hasPaper = c.withDoc && c.kind !== "information";

    // Фото первоисточника (картинки; парсер бумаги кладёт сюда снимок Task Report / фото клиента).
    const photos: string[] = [];
    for (let k = 0; k < c.photos; k++) {
      const useWet = c.text.includes("nass") && wetBuf && k === 0;
      const p = await upload("complaints", `demo-${idx}-${k}`, useWet ? wetBuf : photoBuf[(idx + k) % photoBuf.length]);
      if (p) {
        photos.push(p);
        photoCount += 1;
      }
    }
    photoByCmp.set(c.id, photos);

    // Тело бумаги Auftraggeber.
    const delivered = hasPaper && ["not_received", "wrong_delivery", "ase_place", "parcelshop"].includes(c.kind);
    const deliveredDay = delivered ? rollBack(addDaysIso(c.occurred, -(1 + Math.floor(r() * 3)))) : "";
    const deliveredTime = `1${Math.floor(r() * 7)}:${String(10 + Math.floor(r() * 49))}`;
    const parcelEvents = hasPaper
      ? [
          { at: deDate(rollBack(addDaysIso(c.occurred, -4)), "07:12"), location: LOCATIONS[1], event_no: "10", event: "Sendung im Hub sortiert", info: "" },
          { at: deDate(rollBack(addDaysIso(c.occurred, -3)), "06:48"), location: LOCATIONS[0], event_no: "20", event: "Sendung im Depot eingegangen", info: "" },
          ...(delivered
            ? [{ at: deDate(deliveredDay, deliveredTime), location: LOCATIONS[2], event_no: "30", event: "Zugestellt", info: DELIVERED_INFO[idx % DELIVERED_INFO.length] }]
            : [{ at: deDate(rollBack(addDaysIso(c.occurred, -2)), "09:30"), location: LOCATIONS[2], event_no: "30", event: "In Zustellung", info: "" }]),
        ]
      : [];
    const taskEvents = hasPaper && r() < 0.6
      ? [
          { at: deDate(c.occurred, "08:05"), location: "Kundenservice", event_no: "1", code: "RK01", type: "Reklamation eröffnet", cause: REASON[c.kind], info: "" },
          ...(c.status === "waiting_client" || c.status === "resolved"
            ? [{ at: deDate(c.answered ?? c.occurred, "14:20"), location: "Kundenservice", event_no: "2", code: "RK07", type: "Stellungnahme eingegangen", cause: "", info: "" }]
            : []),
        ]
      : [];
    const flags = hasPaper && c.kind === "not_received"
      ? { ...(r() < 0.5 ? { geo_match: true } : {}), ...(r() < 0.15 ? { warning: true } : {}), ...(r() < 0.12 ? { interview: true } : {}) }
      : {};
    taskSeq += 1;
    const text =
      c.text +
      (c.status === "resolved" ? RESOLVED_TAIL[c.kind]
        : c.status === "lost" && !c.text.includes("verloren") && !c.text.includes("Verlust") ? " Paket nicht wiedergefunden, Auftraggeber meldet Verlust."
        : c.status === "no_consequence" ? " Auftraggeber hat den Vorgang ohne Folgen geschlossen."
        : c.status === "archived" ? " Vorgang archiviert." : "");
    const dueAt = c.dueLegacy || !c.dueDate ? null : endOfDayIn(c.dueDate, tz).toISOString();
    const closedAt = c.closed ? at(c.closed, "15:10") : null;
    const lastTouch = closedAt ?? (c.answered ? at(c.answered, "14:00") : recordedAt);

    complaintRows.push({
      id: c.id,
      organization_id: org,
      parcel_number: c.parcel,
      driver_id: driver.id,
      occurred_on: c.occurred,
      description: text,
      client_status: clientStatusOf(c),
      value: c.value,
      comment: "",
      recorded_by: recorderId(recorded),
      recorded_at: recordedAt,
      updated_at: lastTouch,
      source_photo_paths: photos,
      tour_id: tourId.get(c.tour) ?? null,
      client_tour_no: c.tour,
      client_vehicle_no: hasPaper ? plate : "",
      delivered_at: delivered ? zonedInstant(deliveredDay, deliveredTime, tz) : null,
      delivered_info: delivered ? DELIVERED_INFO[idx % DELIVERED_INFO.length] : "",
      delivery_address: hasPaper ? ADDRESSES[idx % ADDRESSES.length] : "",
      kind: c.kind,
      carrier_category: hasPaper ? CATEGORY[c.kind] : "",
      carrier_reason: hasPaper ? REASON[c.kind] : "",
      client_task_no: hasPaper ? String(413_000_000 + taskSeq * 7919 + Math.floor(r() * 900)) : null,
      client_task_status: hasPaper ? taskStatusOf[c.status] : "",
      client_driver_name: c.driverSource === "client_name" || (hasPaper && r() < 0.4) ? `${driver.full_name.split(" ")[0]} ${driver.full_name.split(" ").slice(-1)[0][0]}.` : "",
      client_flags: flags,
      info_raw: hasPaper && r() < 0.35 ? `Kunde ruft an: ${REASON[c.kind]}. Bitte um schnelle Klärung.` : "",
      handwritten_note: "",
      task_events: taskEvents,
      parcel_events: parcelEvents,
      due_at: dueAt,
      due_from_document: c.dueFromDocument && Boolean(dueAt),
      status: c.status,
      due_legacy: c.dueLegacy,
      resolution: c.status === "resolved" ? "signature" : c.status === "lost" ? "lost" : c.status === "waiting_client" ? "answered" : null,
      closed_at: closedAt,
      driver_source: c.driverSource,
      driver_by_received_date: c.byReceivedDate,
    });
    for (const p of c.extraParcels) parcelRows.push({ id: ctx.id(`claims:cparcel:${c.id}:${p}`), organization_id: org, complaint_id: c.id, parcel_number: p, created_at: recordedAt });

    // История: ответ → закрытие (+ возврат в работу у пары жалоб).
    const actor = recorderId(recorded === "T" ? "K" : recorded);
    let n = 0;
    if (c.answered && c.kind !== "information" && c.status !== "open") {
      const dueIso = dueAt;
      complaintEvent(c, n++, at(c.answered, "10:25"), actor, { from: "open", to: "waiting_client", resolution: "answered", due_at: dueIso });
      if (c.reopen && c.closed) {
        const back = addDaysIso(c.answered, 2);
        complaintEvent(c, n++, at(rollBack(back), "09:40"), actor, { from: "waiting_client", to: "open", resolution: null, due_at: endOfDayIn(addWorkingDays(rollBack(back), 3, NO_HOLIDAYS), tz).toISOString() });
        complaintEvent(c, n++, at(rollBack(addDaysIso(back, 1)), "15:00"), actor, { from: "open", to: "waiting_client", resolution: "answered", due_at: null });
      }
    }
    if (c.closed && c.status !== "waiting_client" && c.status !== "open") {
      const from = c.answered && c.kind !== "information" ? "waiting_client" : "open";
      complaintEvent(c, n++, closedAt!, actor, {
        from, to: c.status, resolution: c.status === "resolved" ? "signature" : c.status === "lost" ? "lost" : null, due_at: null,
      });
    }
    // Водитель сменён на карточке — одна запись у «проверить»-случаев после уточнения.
    if (c.byReceivedDate && c.status !== "open") {
      auditRows.push({
        id: auditId(c.id, 90), organization_id: org, entity_type: "complaint", entity_id: c.id, action: "complaint_driver_changed",
        actor_id: userK, payload: { from: null, to: driver.id, source: "regular_current" }, created_at: at(c.occurred, "16:10"),
      });
    }
  }

  await insertRows(admin, "complaints", complaintRows, "complaints");
  if (parcelRows.length) await insertRows(admin, "complaint_parcels", parcelRows, "complaint_parcels");

  // Свежие комментарии (created_at = сейчас по триггеру): только у карточек последних дней.
  const commentFile = await upload("complaints", "demo-comment-photo", photoBuf[1]);
  const byLabel = (l: string) => cmps.find((c) => c.label === l)!;
  const comments: Row[] = [
    { complaint_id: byLabel("h-new").id, author_id: userK, body: "Fahrer Burak ist informiert, wir fragen die Nachbarn ab. Bitte Zustellfoto aus dem Scanner ziehen.", file_paths: [] },
    { complaint_id: byLabel("h-new").id, author_id: userO, body: "Hab das Foto aus dem Scanner exportiert, hängt unten an.", file_paths: commentFile ? [commentFile] : [] },
    { complaint_id: byLabel("h-today").id, author_id: userK, body: "Kundenfotos sind da. Antwort geht heute vor 14 Uhr an den Auftraggeber raus.", file_paths: [] },
    { complaint_id: byLabel("h-overdue").id, author_id: userT, body: "Das ist längst überfällig. Katharina, bitte heute noch mit dem Fahrer sprechen und rausschicken.", file_paths: [] },
    { complaint_id: byLabel("w-1").id, author_id: userK, body: "Auftraggeber hat den Eingang bestätigt, Entscheidung steht noch aus.", file_paths: [] },
    { complaint_id: byLabel("l-recent").id, author_id: userK, body: "Depot und Fahrzeug nochmal komplett durchsucht, nichts gefunden. Warenschaden-Papier kommt erfahrungsgemäß in ein paar Wochen.", file_paths: [] },
  ].map((c) => ({ organization_id: org, removed_at: null, removed_by: null, ...c, file_paths: c.file_paths }));
  await insertRows(admin, "complaint_comments", comments, "complaint_comments");

  // ── 6. Warenschaden ──
  const wsRows: Row[] = [];
  const wsParcels: Row[] = [];
  const wsMonthsSrc: { received: string; amount: number; lost: boolean }[] = [];
  const wsComments: Row[] = [];
  const wsAudit = (claimId: string, n: number, action: string, payload: Row, whenIso: string, actor: string) =>
    auditRows.push({
      id: ctx.id(`claims:wsaudit:${claimId}:${n}`),
      organization_id: org,
      entity_type: "warenschaden",
      entity_id: claimId,
      action,
      actor_id: actor,
      payload,
      created_at: whenIso,
    });
  const gen = (i: number) => byLabel(`g-${i}`);
  const searchDue = (received: string) => endOfDayIn(addWorkingDays(received, 3, NO_HOLIDAYS), tz).toISOString();
  let wsFile = 0;

  type Ws = {
    label: string;
    status: "expected" | "open" | "found" | "lost" | "rejected" | "no_consequence";
    kind: "lost" | "damaged";
    cmp?: Cmp;
    code: string;
    tour: string;
    parcel?: string;
    received?: string; // дата бумаги
    amount?: number;
    claimNo?: string;
    closed?: string;
    created?: string; // день создания (для expected / no_consequence)
    company?: number;
    driverEur?: number;
    fault?: "light" | "medium" | "gross" | "intent";
    splitComment?: string;
    closingNote?: string;
    noPrior?: boolean;
    priorSignature?: boolean;
    amountMismatch?: boolean;
    foundNote?: string;
    desc?: string;
    weight?: number;
    addressee?: string;
    invoice?: string;
    extra?: string[];
    commentTexts?: string[];
  };
  const lostRecent = byLabel("l-recent");
  const lost20 = byLabel("l-20");
  const closedDay = (c: Cmp) => c.closed ?? c.occurred;
  const recv = (c: Cmp, plus: number) => rollForward(addDaysIso(closedDay(c), plus));
  const wsList: Ws[] = [
    { label: "exp-1", status: "expected", kind: "lost", cmp: lostRecent, code: lostRecent.code, tour: lostRecent.tour, parcel: lostRecent.parcel, created: closedDay(lostRecent) },
    { label: "exp-2", status: "expected", kind: "lost", cmp: lost20, code: lost20.code, tour: lost20.tour, parcel: lost20.parcel, created: closedDay(lost20) },
    // В поиске: просрочен на 3 дня (бумага пришла 6 р.д. назад), срок сегодня, через 2 р.д., свежая.
    { label: "open-overdue", status: "open", kind: "lost", cmp: gen(3), code: gen(3).code, tour: gen(3).tour, parcel: gen(3).parcel,
      received: back3(wd(-3)), amount: 149.9, claimNo: "UHB-2026-04913", weight: 3.4, addressee: "H. Wendt", invoice: "Rechnung Fahrradteile GmbH, 2 Positionen",
      commentTexts: ["Fahrer ist informiert und sucht das Paket im Fahrzeug und bei den Nachbarn.", "Im Depot nochmal die Rollwagen kontrolliert — nichts."] },
    { label: "open-today", status: "open", kind: "damaged", code: "F-07", tour: "T7", received: back3(wdForward(0)), amount: 74.99, claimNo: "UHB-2026-04958",
      noPrior: true, weight: 6.1, addressee: "S. Aydin", invoice: "Rechnung Haushaltswaren Nord, Wasserkocher" , desc: "Beschädigt",
      commentTexts: ["Zu dieser Sendung gibt es keine Reklamation bei uns. Fahrer erinnert sich an nichts Auffälliges."] },
    { label: "open-2d", status: "open", kind: "lost", code: "F-11", tour: "T11", received: back3(wdForward(2)), amount: 219, claimNo: "UHB-2026-04977",
      weight: 1.2, addressee: "Praxis Dr. Hartmann", invoice: "Rechnung Praxisbedarf, Verbandsmaterial", extra: [`6084${String(55_120_000 + 417)}`] },
    { label: "open-new", status: "open", kind: "damaged", code: "F-02", tour: "T2", received: wd(0), amount: 39.5, claimNo: "UHB-2026-05002",
      weight: 2.8, addressee: "J. Petrović", invoice: "Rechnung Büro Bedarf Shop, Tastatur" },
    // Найдены: с подписью клиента.
    { label: "found-1", status: "found", kind: "lost", cmp: gen(23), code: gen(23).code, tour: gen(23).tour, parcel: gen(23).parcel,
      received: recv(gen(23), 12), amount: 98, claimNo: "UHB-2026-03481", closed: undefined, foundNote: "Paket beim Nachbarn gefunden, Kunde hat den Empfang unterschrieben.",
      priorSignature: true, weight: 2.2, addressee: "K. Lorenz", invoice: "Rechnung Kinderkleidung Online" },
    { label: "found-2", status: "found", kind: "damaged", code: "F-04", tour: "T4", received: rollBack(ctx.D(-84)), amount: 56.4, claimNo: "UHB-2026-02875",
      foundNote: "Schaden war bereits im Hub entstanden, Auftraggeber hat den Fall zurückgenommen. Fahrer-Foto beigefügt.", noPrior: true,
      weight: 4.9, addressee: "M. Tran", invoice: "Rechnung Lautsprecher, Zubehör" },
    // Потеряно: доли и степень вины.
    { label: "lost-half", status: "lost", kind: "lost", cmp: gen(13), code: gen(13).code, tour: gen(13).tour, parcel: gen(13).parcel,
      received: recv(gen(13), 14), amount: 148.5, claimNo: "UHB-2026-03012", company: 74.25, driverEur: 74.25, fault: "medium",
      splitComment: "Gespräch mit dem Fahrer: Paket ohne Rücksprache beim Nachbarn abgegeben, Nachbar nicht namentlich erfasst. Hälfte-Hälfte.",
      weight: 5.0, addressee: "R. Jansen", invoice: "Rechnung Sportartikel, Laufschuhe" },
    { label: "lost-company", status: "lost", kind: "lost", cmp: gen(33), code: gen(33).code, tour: gen(33).tour, parcel: gen(33).parcel,
      received: recv(gen(33), 15), amount: 62.9, claimNo: "UHB-2026-01644", company: 62.9, driverEur: 0,
      splitComment: "Paket war nachweislich im Depot beschädigt und verschwunden, den Fahrer trifft keine Schuld. Trägt die Firma.",
      weight: 1.6, addressee: "A. Costa", invoice: "Rechnung Kosmetik Versand" },
    { label: "lost-gross", status: "lost", kind: "lost", cmp: gen(43), code: gen(43).code, tour: gen(43).tour, parcel: gen(43).parcel,
      received: recv(gen(43), 11), amount: 389, claimNo: "UHB-2025-11208", company: 100, driverEur: 289, fault: "gross",
      splitComment: "Paket trotz fehlender Abstellgenehmigung vor der Haustür abgelegt, laut Foto frei zugänglich. Fahrer trägt den Großteil, Firma übernimmt 100 €.",
      weight: 8.3, addressee: "L. Fischer", invoice: "Rechnung Elektronik, Tablet mit Hülle", extra: [`6084${String(20_330_000 + 91)}`] },
    { label: "lost-light", status: "lost", kind: "damaged", code: "F-12", tour: "T12", received: rollBack(ctx.D(-47)), amount: 54.99, claimNo: "UHB-2026-03877",
      company: 20, driverEur: 34.99, fault: "light", noPrior: true,
      splitComment: "Karton beim Absetzen gegen die Treppenstufe gestoßen, Fahrer gibt es zu. Leichte Fahrlässigkeit, Selbstbeteiligung 34,99 €.",
      weight: 3.1, addressee: "D. Keller", invoice: "Rechnung Haushalt Online, Standmixer" },
    { label: "rejected-1", status: "rejected", kind: "damaged", code: "F-05", tour: "T5", received: rollBack(ctx.D(-33)), amount: 129, claimNo: "UHB-2026-03655",
      closingNote: "Forderung abgelehnt: Verpackung war nach Fotos nicht versandfähig (kein Füllmaterial), Auftraggeber hat zugestimmt.",
      weight: 2.4, addressee: "E. Bauer", invoice: "Rechnung Keramik Manufaktur, Vase" },
    // Без последствий: бумага так и не пришла, крон закрыл через 60 дней.
    { label: "noc-1", status: "no_consequence", kind: "lost", cmp: gen(53), code: gen(53).code, tour: gen(53).tour, parcel: gen(53).parcel, created: closedDay(gen(53)) },
  ];

  let n = 0;
  for (const w of wsList) {
    const id = ctx.id(`claims:ws:${w.label}`);
    const driver = ctx.employee(w.code);
    const parcel = w.parcel ?? w.cmp?.parcel ?? parcelNo(`ws-${w.label}`);
    const driverSource = w.cmp ? "complaint" : n % 2 ? "manual" : "plan";
    n += 1;
    const received = w.received;
    const createdDay = w.created ?? (received ? rollBack(addDaysIso(received, 0)) : ctx.today);
    // Закрытие (для found/lost/rejected) — через 2–8 дней после прихода бумаги, но не позже вчера.
    const closeDay = w.status === "found" || w.status === "lost" || w.status === "rejected"
      ? (() => {
          const r = ctx.rand(`claims:wsclose:${w.label}`);
          let d = rollForward(addDaysIso(received!, 2 + Math.floor(r() * 6)));
          if (d >= ctx.today) d = rollBack(addDaysIso(ctx.today, -1));
          return d;
        })()
      : null;
    const createdAt = w.status === "expected" ? at(createdDay, "11:30") : w.status === "no_consequence" ? at(createdDay, "11:30") : at(received!, "09:20");
    const sweepDay = w.status === "no_consequence" ? addDaysIso(createdDay, 60) : null;
    const closedAt = closeDay ? at(closeDay, "13:45") : sweepDay ? zonedInstant(sweepDay, "03:00", tz) : null;
    const hasPaper = Boolean(received);

    // Файлы бумаги.
    const sourcePaths: string[] = [];
    const kinds: Record<string, string> = {};
    if (hasPaper) {
      const uhb = await upload("warenschaden", `demo-${wsFile}-uhb`, paperBuf);
      if (uhb) {
        sourcePaths.push(uhb);
        kinds[uhb] = "uhb";
      }
      if (w.kind === "damaged") {
        const ph = await upload("warenschaden", `demo-${wsFile}-foto`, photoBuf[wsFile % photoBuf.length]);
        if (ph) {
          sourcePaths.push(ph);
          kinds[ph] = "other";
        }
      }
    }
    const proofPaths: string[] = [];
    if (w.status === "found") {
      const p = await upload("warenschaden", `demo-${wsFile}-proof`, paperBuf);
      if (p) proofPaths.push(p);
    }
    const splitPaths: string[] = [];
    if (w.status === "lost" && (w.driverEur ?? 0) > 0) {
      const p = await upload("warenschaden", `demo-${wsFile}-aktennotiz`, paperBuf);
      if (p) splitPaths.push(p);
    }
    wsFile += 1;

    const lostStatus = w.status === "lost";
    const decidedAt = lostStatus && closeDay ? at(closeDay, "13:40") : null;
    wsRows.push({
      id,
      organization_id: org,
      complaint_id: w.cmp?.id ?? null,
      parcel_number: parcel,
      status: w.status,
      status_changed_at: closedAt ?? createdAt,
      received_on: received ?? null,
      search_due_at: w.status === "open" && received ? searchDue(received) : null,
      closed_at: closedAt,
      closing_note: w.status === "rejected" ? (w.closingNote ?? "") : w.status === "found" ? (w.foundNote ?? "") : "",
      kind: hasPaper || w.cmp ? w.kind : null,
      amount_eur: w.amount ?? null,
      amount_mismatch: false,
      client_claim_no: w.claimNo ?? null,
      letter_date: received ? rollBack(addDaysIso(received, -3)) : null,
      apl_date: received ? rollBack(addDaysIso(received, -7)) : null,
      weight_kg: w.weight ?? null,
      delivery_address: hasPaper ? ADDRESSES[(n * 5) % ADDRESSES.length] : "",
      invoice_note: w.invoice ?? "",
      addressee: w.addressee ?? "",
      creditor_no: hasPaper ? "K-100245" : "",
      depot_code: hasPaper ? "BER-S" : "",
      client_tour_no: w.tour,
      driver_id: driver.id,
      driver_source: driverSource,
      no_prior_complaint: Boolean(w.noPrior),
      prior_signature: Boolean(w.priorSignature),
      source_file_paths: sourcePaths,
      source_file_kinds: kinds,
      proof_file_paths: proofPaths,
      company_eur: lostStatus ? (w.company ?? 0) : null,
      driver_eur: lostStatus ? (w.driverEur ?? 0) : null,
      fault_level: lostStatus ? (w.fault ?? null) : null,
      split_comment: lostStatus ? (w.splitComment ?? "") : "",
      split_file_paths: splitPaths,
      split_decided_by: lostStatus ? userT : null,
      split_decided_at: decidedAt,
      created_by: userK,
      created_at: createdAt,
      updated_at: closedAt ?? createdAt,
    });
    for (const p of w.extra ?? []) wsParcels.push({ id: ctx.id(`claims:wsparcel:${id}:${p}`), organization_id: org, claim_id: id, parcel_number: p, created_at: createdAt });
    if (hasPaper && w.amount != null && received) wsMonthsSrc.push({ received, amount: w.amount, lost: lostStatus });

    // История требования.
    let e = 0;
    if (w.status === "expected" || w.status === "no_consequence") {
      wsAudit(id, e++, "warenschaden_expected", { complaint_id: w.cmp?.id ?? null }, createdAt, userK);
    }
    if (hasPaper) {
      wsAudit(id, e++, "warenschaden_status_changed", { from: w.cmp ? "expected" : null, to: "open", note: null }, createdAt, userK);
    }
    if (w.status === "found") {
      wsAudit(id, e++, "warenschaden_status_changed", { from: "open", to: "found", note: w.foundNote ?? null }, closedAt!, userK);
    } else if (w.status === "rejected") {
      wsAudit(id, e++, "warenschaden_status_changed", { from: "open", to: "rejected", note: w.closingNote ?? null }, closedAt!, userK);
    } else if (lostStatus) {
      wsAudit(
        id, e++, "warenschaden_status_changed",
        { from: "open", to: "lost", note: null, split: { company_eur: w.company ?? 0, driver_eur: w.driverEur ?? 0, fault_level: w.fault ?? null } },
        closedAt!, userT,
      );
    } else if (w.status === "no_consequence") {
      wsAudit(id, e++, "warenschaden_status_changed", { from: "expected", to: "no_consequence", source: "sweep", days: 60 }, closedAt!, userK);
    }
    if (w.cmp && hasPaper && driver.id !== ctx.employee(w.cmp.code).id) {
      wsAudit(id, e++, "warenschaden_driver_changed", { from: ctx.employee(w.cmp.code).id, to: driver.id, source: "manual" }, createdAt, userK);
    }
    for (const [ci, body] of (w.commentTexts ?? []).entries()) {
      wsComments.push({ organization_id: org, claim_id: id, author_id: ci % 2 ? userO : userK, body, file_paths: [], removed_at: null, removed_by: null });
    }
  }

  // Ссылка жалоба «lost» → Warenschaden: у жалоб без своего требования не врём, что оно есть.
  await insertRows(admin, "warenschaden_claims", wsRows, "warenschaden_claims");
  if (wsParcels.length) await insertRows(admin, "warenschaden_parcels", wsParcels, "warenschaden_parcels");
  if (wsComments.length) await insertRows(admin, "warenschaden_comments", wsComments, "warenschaden_comments");

  // Итоги месяцев: «оплачено фирмой» = сумма потерянных (фирма заплатила Auftraggeber), остальное — разница.
  const byMonth = new Map<string, { claimed: number; lostSum: number }>();
  for (const s of wsMonthsSrc) {
    const m = s.received.slice(0, 7);
    const cur = byMonth.get(m) ?? { claimed: 0, lostSum: 0 };
    cur.claimed += s.amount;
    if (s.lost) cur.lostSum += s.amount;
    byMonth.set(m, cur);
  }
  const thisMonth = ctx.today.slice(0, 7);
  const monthRows: Row[] = [];
  const receiptPath = await upload("warenschaden", "demo-monat-beleg", paperBuf);
  for (const [m, v] of [...byMonth.entries()].sort()) {
    if (m >= thisMonth) continue; // текущий месяц ещё идёт — итог вносят в его последний рабочий день
    const first = `${m}-01`;
    const nextMonth = addDaysIso(`${m}-28`, 5).slice(0, 8) + "01";
    monthRows.push({
      id: ctx.id(`claims:month:${m}`),
      organization_id: org,
      month: first,
      company_paid_eur: round2(v.lostSum),
      paid_on: rollForward(addDaysIso(nextMonth, 6)),
      note: `Abrechnung ${MONTH_NAMES_DE[Number(m.slice(5, 7)) - 1]}: Gutschriften des Auftraggebers verrechnet.`,
      file_paths: receiptPath ? [receiptPath] : [],
      entered_by: userO,
      entered_at: at(rollForward(addDaysIso(nextMonth, 6)), "10:15"),
      updated_at: at(rollForward(addDaysIso(nextMonth, 6)), "10:15"),
    });
  }
  if (monthRows.length) await insertRows(admin, "warenschaden_months", monthRows, "warenschaden_months");

  await insertRows(admin, "audit_log", auditRows, "audit_log");

  // ── 7. Итог ──
  const statuses: Record<string, number> = {};
  for (const c of cmps) statuses[`complaint:${c.status}`] = (statuses[`complaint:${c.status}`] ?? 0) + 1;
  for (const w of wsList) statuses[`warenschaden:${w.status}`] = (statuses[`warenschaden:${w.status}`] ?? 0) + 1;
  return {
    rows: {
      complaints: complaintRows.length,
      complaint_parcels: parcelRows.length,
      complaint_comments: comments.length,
      warenschaden_claims: wsRows.length,
      warenschaden_parcels: wsParcels.length,
      warenschaden_comments: wsComments.length,
      warenschaden_months: monthRows.length,
      audit_log: auditRows.length,
      complaint_photos: photoCount,
    },
    statuses,
    notes: [
      "complaint_comments/warenschaden_comments: created_at ставит триггер (сейчас) — комментарии только у свежих карточек",
      "scenes/parcel-wet.jpg пока null — у «нассе» жалоб фото из stock/parcel-*.jpg",
    ],
  };
}
