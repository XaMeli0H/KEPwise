// src/lib/demo/year/insurance.ts — часть «год работы»: страховки.
//
// Базовый сид (seed.ts) кладёт три полиса фирмы/парка и по одному на машину, всё «Aktiv» и
// с датами далеко за окном напоминаний. Реальная фирма через год выглядит иначе, поэтому часть
// ДОПИСЫВАЕТ реестр до полного набора состояний, которые умеет показывать модуль:
//   * active — большинство;
//   * истекает в окне 60 дней (жёлтое напоминание) — два полиса машин;
//   * Kündigungsfrist через ~2,5 недели (жёлтое) — Rechtsschutz;
//   * просрочен, но продление ещё не внесено (статус active, срок прошёл → красное, в реестре
//     «expired») — один полис машины;
//   * expired и заменён преемником (другой страховщик, новый номер) — Vollkasko B-DT 2009;
//   * cancelled — прежний Rechtsschutz, заменён новым;
//   * Versicherungssumme ниже требования заказчика — Betriebshaftpflicht.
// Плюс карточки «до конца»: история взносов (повышение при продлении), брокер и контакт,
// Selbstbeteiligung, заметки, файл-заглушка полиса в блоке «Dokumente».
//
// Идемпотентность: свои полисы (id от `ctx.id`) удаляются перед вставкой, вместе с их взносами
// и файлами (каскад). Базовые строки только ОБНОВЛЯЮТСЯ — по номеру полиса (фирма/парк) и по
// машине (полисы машин), значения вычислены от «сегодня», повтор даёт то же самое. Взносы
// базовых полисов не пересоздаются: к ним добавляется более ранний (свой id), а у базового
// правится только пометка. Пишем лишь в головную организацию; депо не трогаем.
import { addMonthsClamped } from "@/lib/marktzugang/dates";
import { displayStatus } from "@/lib/insurance/coverage";
import { policyDeadlines } from "@/lib/insurance/deadlines";
import type { YearCtx, YearPartSummary, YearVehicle } from "./context";
import { deleteByIds, insertRows, must } from "./context";
import { uploadInsuranceFiles } from "./insurance-files";

type Row = Record<string, unknown>;

interface BasePolicy {
  id: string;
  scope: string;
  vehicle_id: string | null;
  kind: string;
  insurer: string;
  policy_number: string;
  starts_on: string | null;
  expires_on: string | null;
  deductible: number | null;
}
interface BasePremium {
  id: string;
  policy_id: string;
  valid_from: string;
  amount: number;
  period: string;
}

const BROKER = "Oeconomia Versicherungsmakler";
const BROKER_CONTACT = "Petra Lindner, Tel. 030 4417 2208";

/** Что дописываем к базовому полису машины (по госномеру). Остальные получают общий минимум. */
interface VehiclePatch {
  note?: string;
  /** Срок от «сегодня» в днях (отрицательный — уже прошёл). */
  expiresIn?: number;
  /** Статус: по умолчанию active. */
  status?: "active" | "expired";
  broker?: boolean;
}
const VEHICLE_PATCH: Record<string, VehiclePatch> = {
  "B-DT 2001": { note: "Auffahrunfall (fremdverschuldet): Regulierung läuft über die gegnerische Versicherung, keine Hochstufung zu erwarten." },
  "B-DT 2003": { note: "Leasingfahrzeug: Vollkasko ist laut Leasingvertrag Pflicht, Sicherungsschein liegt der Leasinggesellschaft vor.", broker: true },
  "B-DT 2004": { note: "Fahrzeug steht in der Werkstatt (Getriebe). Vertrag läuft unverändert weiter, keine Abmeldung." },
  "B-DT 2005": { expiresIn: -3, note: "Verlängerung angefragt, die neue Police steht noch aus. Bis dahin Deckungszusage per E-Mail der HUK.", broker: true },
  "B-DT 2006": { note: "Leasing (Mercedes-Benz Bank): Vollkasko Pflicht. Rangierschaden vom Hinterhof an die Allianz gemeldet, Selbstbeteiligung wird abgezogen.", broker: true },
  "B-DT 2008": { expiresIn: 12, note: "Verlängerungsangebot liegt vor, Beitrag unverändert. Unterschrift durch die Geschäftsführung offen.", broker: true },
  "B-DT 2009": { expiresIn: -26, status: "expired", note: "Zum Ablauf gewechselt: Nachfolger bei der Allianz mit besserem Leistungsumfang, die Police der HUK-COBURG ist beendet.", broker: true },
  "B-DT 2010": { note: "Spiegelschaden (Fahrerflucht) ist über die Teilkasko nicht gedeckt, daher nicht gemeldet." },
  "B-DT 2011": { expiresIn: 41, note: "Vergleich mit zwei Angeboten läuft, Entscheidung vor Ablauf." },
  "B-DT 2012": { note: "Leasing (Mercedes-Benz Bank): Vollkasko Pflicht, Elektrofahrzeug mit Batterieschutz.", broker: true },
};

/** Старт договора: машина куплена не раньше, чем указано в `year`; не глубже 30 месяцев назад. */
function origin(ctx: YearCtx, v: YearVehicle, i: number): string {
  const floor = addMonthsClamped(ctx.today, -30);
  const bought = `${v.year ?? 2022}-04-01`;
  const start = bought > floor ? bought : floor;
  return ctx.D(Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${ctx.today}T00:00:00Z`)) / 86_400_000) + (i % 5) * 9);
}

export async function seedYearInsurance(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId: org, ownerUserId } = ctx;
  const notes: string[] = [];
  const rows: Record<string, number> = {};
  const count = (table: string, n: number) => (rows[table] = (rows[table] ?? 0) + n);
  const pid = (key: string) => ctx.id(`ins:pol:${key}`);
  const yearsBack = (n: number) => addMonthsClamped(ctx.today, -12 * n);

  // ── 0. Убираем своё: полисы по детерминированным id (взносы и файлы уходят каскадом) ──
  const companionPlates = ["B-DT 2003", "B-DT 2012"];
  const COMPANY_KEYS = ["rs_old", "rs_new", "elektronik", "cyber", "bg"];
  const ownKeys = [
    ...COMPANY_KEYS,
    ...companionPlates.map((p) => `comp:${p}`),
    "succ:B-DT 2009",
  ];
  const ownIds = ownKeys.map(pid);
  await deleteByIds(admin, "insurance_policies", ownIds, "insurance own policies");
  const premId = (key: string) => ctx.id(`ins:prem:${key}`);
  const fileId = (key: string) => ctx.id(`ins:file:${key}`);

  // ── 1. Базовые полисы головной фирмы ──
  const base = (await must(
    admin
      .from("insurance_policies")
      .select("id, scope, vehicle_id, kind, insurer, policy_number, starts_on, expires_on, deductible")
      .eq("organization_id", org)
      .limit(1000),
    "insurance policies",
  )) as BasePolicy[];
  const byNumber = new Map(base.map((p) => [p.policy_number, p]));
  const fleetIds = new Set(ctx.fleet.map((v) => v.id));
  const vehiclePolicies = new Map<string, BasePolicy>(); // vehicle_id → базовый полис
  for (const p of base) {
    if (p.scope === "vehicle" && p.vehicle_id && fleetIds.has(p.vehicle_id) && !ownIds.includes(p.id)) {
      if (!vehiclePolicies.has(p.vehicle_id)) vehiclePolicies.set(p.vehicle_id, p);
    }
  }
  // Прежние свои взносы/файлы базовых полисов (с прошлого запуска) убираем ДО чтения взносов:
  // иначе свой «ранний» взнос прошлого запуска сойдёт за базовый.
  const oldPremIds: string[] = [];
  const oldFileIds: string[] = [];
  for (const p of base) {
    oldPremIds.push(premId(`early:${p.id}`), premId(`fleet:${p.id}:0`), premId(`fleet:${p.id}:1`), premId(`fleet:${p.id}:2`));
    oldFileIds.push(fileId(`${p.id}:schein`), fileId(`${p.id}:extra`));
  }
  await deleteByIds(admin, "insurance_premiums", oldPremIds, "insurance own premiums");
  await deleteByIds(admin, "insurance_files", oldFileIds, "insurance own files");
  const basePremiums = (await must(
    admin.from("insurance_premiums").select("id, policy_id, valid_from, amount, period").eq("organization_id", org).limit(2000),
    "insurance premiums",
  )) as BasePremium[];
  const premiumRows: Row[] = [];
  const fileRows: Row[] = [];
  const pdfs: Array<{ path: string; title: string; subtitle: string; lines?: string[] }> = [];
  const patchPolicy = async (id: string, patch: Row) => {
    const data = await must(admin.from("insurance_policies").update(patch).eq("id", id).select("id"), "insurance policy update");
    if (!data?.length) throw new Error(`demo year insurance — полис ${id} не обновился`);
    count("insurance_policies (updated)", 1);
  };
  const addFile = (policyId: string, key: string, title: string, subtitle: string, lines: string[], file: string) => {
    const path = `${org}/insurance/${policyId}/${file}`;
    fileRows.push({ id: fileId(key), organization_id: org, policy_id: policyId, file_path: path, title, created_by: ownerUserId });
    pdfs.push({ path, title, subtitle, lines });
  };
  const addPremium = (policyId: string, key: string, validFrom: string, amount: number, period: string, note: string) =>
    premiumRows.push({ id: premId(key), organization_id: org, policy_id: policyId, valid_from: validFrom, amount, period, note, created_by: ownerUserId });

  // ── 2. Полисы фирмы и парка: правим на месте ──
  const vh = byNumber.get("VH-4711");
  const bh = byNumber.get("BH-2200");
  const fl = byNumber.get("FL-9900");
  if (!vh || !bh || !fl) notes.push("не найден один из базовых полисов фирмы (VH-4711 / BH-2200 / FL-9900)");

  if (vh) {
    await patchPolicy(vh.id, {
      broker: BROKER,
      broker_contact: BROKER_CONTACT,
      note: "Pflichtversicherung nach § 7a GüKG. Bestätigung für GLS und DPD jedes Jahr zum Vertragsstart neu anfordern.",
    });
    addFile(vh.id, `${vh.id}:schein`, "Versicherungsschein VH-4711", `KRAVAG-LOGISTIC · VH-4711`, ["Verkehrshaftungsversicherung nach § 7a GüKG", "Versicherungssumme: 1.000.000 EUR"], "versicherungsschein.pdf");
    addFile(vh.id, `${vh.id}:extra`, "Versicherungsbestätigung für Auftraggeber (GLS, DPD)", `KRAVAG-LOGISTIC · VH-4711`, ["Bestätigung der Deckung für den Subunternehmervertrag", "Ausgestellt über den Makler"], "versicherungsbestaetigung-auftraggeber.pdf");
  }
  if (bh) {
    await patchPolicy(bh.id, {
      broker: BROKER,
      broker_contact: BROKER_CONTACT,
      coverage_amount: 2_000_000,
      required_coverage: 3_000_000,
      note: "Der Rahmenvertrag mit dem Auftraggeber verlangt 3 Mio. EUR. Aufstockung beim Makler angefragt, Angebot steht noch aus.",
    });
    addFile(bh.id, `${bh.id}:schein`, "Versicherungsschein BH-2200", `Allianz · BH-2200`, ["Betriebshaftpflichtversicherung", "Versicherungssumme: 2.000.000 EUR"], "versicherungsschein.pdf");
    addFile(bh.id, `${bh.id}:extra`, "Angebot Aufstockung auf 3 Mio. EUR", `Allianz · BH-2200`, ["Anfrage des Maklers, Antwort offen"], "angebot-aufstockung.pdf");
  }
  if (fl) {
    await patchPolicy(fl.id, {
      broker: "",
      broker_contact: "",
      note: "Flottenvertrag für alle Transporter der Firma. Eigene Policen einzelner Fahrzeuge gehen vor.",
    });
    // У флотского базовых взносов нет: три года, повышение каждый раз.
    [[2, 7640], [1, 8190], [0, 8960]].forEach(([back, amount], n) =>
      addPremium(fl.id, `fleet:${fl.id}:${n}`, yearsBack(back), amount, "year", back === 0 ? "Anpassung nach Flottenerweiterung" : back === 1 ? "Schadenfreiheitsrabatt angepasst" : "Vertragsbeginn"),
    );
    addFile(fl.id, `${fl.id}:schein`, "Versicherungsschein FL-9900", `HUK-COBURG · FL-9900`, ["Kfz-Haftpflicht, Flottenvertrag", "Versicherungssumme: 50.000.000 EUR pauschal"], "versicherungsschein.pdf");
  }

  // У базовых взносов фирмы: пометка о повышении на последнем (правка по id, повтор безопасен).
  for (const p of [vh, bh]) {
    if (!p) continue;
    const mine = basePremiums.filter((r) => r.policy_id === p.id).sort((a, b) => a.valid_from.localeCompare(b.valid_from));
    for (const [n, r] of mine.entries()) {
      const note = n === 0 ? "Vertragsbeginn" : n === mine.length - 1 ? "Beitragsanpassung zur Verlängerung" : "Beitragsanpassung";
      await must(admin.from("insurance_premiums").update({ note }).eq("id", r.id).select("id"), "premium note");
    }
  }

  // ── 3. Новые полисы фирмы ──
  const newPolicies: Row[] = [];
  const company = (key: string, p: Row) =>
    newPolicies.push({
      id: pid(key),
      organization_id: org,
      scope: "company",
      vehicle_id: null,
      kind_note: null,
      broker: "",
      broker_contact: "",
      coverage_amount: null,
      required_coverage: null,
      deductible: null,
      starts_on: null,
      expires_on: null,
      main_due_on: null,
      notice_months: null,
      status: "active",
      note: "",
      created_by: ownerUserId,
      ...p,
    });

  // Rechtsschutz: новый тариф с Kündigungsfrist через ~2,5 недели; прежний расторгнут.
  const rsMainDue = addMonthsClamped(ctx.D(18), 3);
  const rsStart = addMonthsClamped(rsMainDue, -12);
  const rsOldStart = addMonthsClamped(rsStart, -48);
  company("rs_old", {
    kind: "rechtsschutz", insurer: "ARAG", policy_number: "RS-3381-17", starts_on: rsOldStart,
    expires_on: ctx.D(Math.round((Date.parse(`${rsStart}T00:00:00Z`) - Date.parse(`${ctx.today}T00:00:00Z`)) / 86_400_000) - 1),
    status: "cancelled", deductible: 150, broker: BROKER, broker_contact: BROKER_CONTACT,
    note: "Gekündigt: kein Verkehrs-Rechtsschutz für die Fahrer enthalten. Ersetzt durch den neuen Vertrag bei Roland, Kündigungsbestätigung liegt vor.",
  });
  company("rs_new", {
    kind: "rechtsschutz", insurer: "Roland", policy_number: "RL-90412-26", starts_on: rsStart, main_due_on: rsMainDue, notice_months: 3,
    deductible: 250, broker: BROKER, broker_contact: BROKER_CONTACT,
    note: "Kündigungsfrist läuft: Vergleichsangebot der Gothaer liegt vor. Bis Fristende entscheiden, sonst verlängert sich der Vertrag um ein Jahr.",
  });
  company("elektronik", {
    kind: "elektronik", insurer: "Zurich", policy_number: "EL-55120-24", starts_on: addMonthsClamped(ctx.today, -26),
    main_due_on: addMonthsClamped(ctx.today, 7), notice_months: 1, coverage_amount: 45_000, deductible: 250,
    broker: BROKER, broker_contact: BROKER_CONTACT, note: "Scanner, Handhelds und Drucker im Depot, inklusive Glasbruch und Sturzschäden.",
  });
  company("cyber", {
    kind: "cyber", insurer: "Hiscox", policy_number: "CY-77310-25", starts_on: addMonthsClamped(ctx.today, -14),
    main_due_on: addMonthsClamped(ctx.today, 10), notice_months: 3, coverage_amount: 250_000, deductible: 1000,
    broker: BROKER, broker_contact: BROKER_CONTACT, note: "Abgeschlossen nach der Kundenanfrage zur IT-Sicherheit im Rahmenvertrag.",
  });
  company("bg", {
    kind: "bg_verkehr", insurer: "BG Verkehr", policy_number: "Mitgl.-Nr. 4400187", starts_on: addMonthsClamped(ctx.today, -60),
    note: "Pflichtmitgliedschaft in der gesetzlichen Unfallversicherung. Beitragsbescheid kommt jährlich im April, Lohnsummenmeldung bis Februar.",
  });

  addPremium(pid("rs_old"), "rs_old:0", rsOldStart, 412, "year", "Vertragsbeginn");
  addPremium(pid("rs_old"), "rs_old:1", addMonthsClamped(rsOldStart, 24), 436, "year", "Beitragsanpassung");
  addPremium(pid("rs_new"), "rs_new:0", rsStart, 468, "year", "Vertragsbeginn");
  addPremium(pid("elektronik"), "el:0", addMonthsClamped(ctx.today, -26), 540, "year", "Vertragsbeginn");
  addPremium(pid("elektronik"), "el:1", addMonthsClamped(ctx.today, -14), 585, "year", "Beitragsanpassung nach Geräteerweiterung");
  addPremium(pid("cyber"), "cy:0", addMonthsClamped(ctx.today, -14), 890, "year", "Vertragsbeginn");
  addPremium(pid("bg"), "bg:0", addMonthsClamped(ctx.today, -24), 1940, "year", "Beitragsbescheid");
  addPremium(pid("bg"), "bg:1", addMonthsClamped(ctx.today, -12), 2075, "year", "Beitragsbescheid");

  addFile(pid("rs_old"), "rs_old:schein", "Versicherungsschein RS-3381-17 (beendet)", "ARAG · RS-3381-17", ["Rechtsschutzversicherung, Vertrag beendet"], "versicherungsschein.pdf");
  addFile(pid("rs_old"), "rs_old:kuend", "Kündigungsbestätigung ARAG", "ARAG · RS-3381-17", ["Bestätigung der Kündigung zum Vertragsende"], "kuendigungsbestaetigung.pdf");
  addFile(pid("rs_new"), "rs_new:schein", "Versicherungsschein RL-90412-26", "Roland · RL-90412-26", ["Rechtsschutzversicherung inkl. Verkehrs-Rechtsschutz"], "versicherungsschein.pdf");
  addFile(pid("rs_new"), "rs_new:angebot", "Vergleichsangebot Gothaer", "Gothaer · Angebot", ["Zum Vergleich vor Fristende"], "vergleichsangebot-gothaer.pdf");
  addFile(pid("elektronik"), "el:schein", "Versicherungsschein EL-55120-24", "Zurich · EL-55120-24", ["Elektronikversicherung, Versicherungssumme 45.000 EUR"], "versicherungsschein.pdf");
  addFile(pid("cyber"), "cy:schein", "Versicherungsschein CY-77310-25", "Hiscox · CY-77310-25", ["Cyber-Versicherung, Versicherungssumme 250.000 EUR"], "versicherungsschein.pdf");
  addFile(pid("bg"), "bg:bescheid", "Beitragsbescheid BG Verkehr", "BG Verkehr · Mitgl.-Nr. 4400187", ["Jahresbeitrag der gesetzlichen Unfallversicherung"], "beitragsbescheid.pdf");

  // ── 4. Полисы машин ──
  const vehiclePatches: Array<{ id: string; patch: Row }> = [];
  const newVehiclePolicies: Row[] = [];
  const vehicleBase = (v: YearVehicle, key: string, p: Row): Row => ({
    id: pid(key),
    organization_id: org,
    scope: "vehicle",
    vehicle_id: v.id,
    kind_note: null,
    broker: "",
    broker_contact: "",
    coverage_amount: null,
    required_coverage: null,
    deductible: null,
    starts_on: null,
    expires_on: null,
    main_due_on: null,
    notice_months: null,
    status: "active",
    note: "",
    created_by: ownerUserId,
    ...p,
  });

  for (const [i, v] of ctx.fleet.entries()) {
    const bp = vehiclePolicies.get(v.id);
    if (!bp) continue;
    const spec = VEHICLE_PATCH[v.plate_number] ?? {};
    const start = origin(ctx, v, i);
    const premiums = basePremiums.filter((r) => r.policy_id === bp.id).sort((a, b) => a.valid_from.localeCompare(b.valid_from));
    const current = premiums[premiums.length - 1];
    const patch: Row = { starts_on: start };
    if (spec.expiresIn != null) patch.expires_on = ctx.D(spec.expiresIn);
    patch.status = spec.status ?? "active";
    if (spec.note) patch.note = spec.note;
    if (spec.broker) {
      patch.broker = BROKER;
      patch.broker_contact = BROKER_CONTACT;
    }
    vehiclePatches.push({ id: bp.id, patch });

    // История взносов: первый (дешевле) и действующий — после повышения при продлении.
    if (current && start < current.valid_from) {
      addPremium(bp.id, `early:${bp.id}`, start, Math.round(Number(current.amount) * 0.88 * 100) / 100, current.period, "Vertragsbeginn");
      await must(admin.from("insurance_premiums").update({ note: "Beitragsanpassung zur Verlängerung" }).eq("id", current.id).select("id"), "premium note");
    }
    const expiredOld = spec.status === "expired";
    addFile(
      bp.id, `${bp.id}:schein`,
      expiredOld ? `Police ${bp.policy_number} (beendet)` : `Versicherungsschein ${bp.policy_number}`,
      `${bp.insurer} · ${bp.policy_number}`,
      [`${v.plate_number} · ${[v.make, v.model].filter(Boolean).join(" ")}`, expiredOld ? "Vertrag zum Ablauf beendet" : "Kfz-Versicherung für das Fahrzeug"],
      "versicherungsschein.pdf",
    );

    // Преемник просроченного полиса: другой страховщик, новый номер, тот же вид.
    if (expiredOld) {
      const succStart = ctx.D((spec.expiresIn ?? 0) + 1);
      newVehiclePolicies.push(
        vehicleBase(v, `succ:${v.plate_number}`, {
          kind: bp.kind, insurer: "Allianz", policy_number: `VS-${4800 + i}-${ctx.today.slice(0, 4)}`, starts_on: succStart,
          expires_on: addMonthsClamped(succStart, 12), deductible: 500, broker: BROKER, broker_contact: BROKER_CONTACT,
          note: "Nachfolgepolice nach dem Wechsel von der HUK-COBURG. Leasing-Vorgabe (Vollkasko) erfüllt.",
        }),
      );
      addPremium(pid(`succ:${v.plate_number}`), `succ:${v.plate_number}:0`, succStart, 112, "month", "Vertragsbeginn, Wechsel von HUK-COBURG");
      addFile(pid(`succ:${v.plate_number}`), `succ:${v.plate_number}:schein`, `Versicherungsschein VS-${4800 + i}-${ctx.today.slice(0, 4)}`, "Allianz · Nachfolgepolice", [`${v.plate_number} · ${[v.make, v.model].filter(Boolean).join(" ")}`, "Vollkasko, Selbstbeteiligung 500 EUR"], "versicherungsschein.pdf");
    }

    // Лизинговые Vollkasko-фургоны несут ещё и собственную Haftpflicht.
    if (companionPlates.includes(v.plate_number)) {
      const exp = ctx.D(v.plate_number === "B-DT 2003" ? 140 : 220);
      newVehiclePolicies.push(
        vehicleBase(v, `comp:${v.plate_number}`, {
          kind: "kfz_haftpflicht", insurer: "HUK-COBURG", policy_number: `VS-H-${4800 + i}-${ctx.today.slice(0, 4)}`, starts_on: start,
          expires_on: exp, broker: BROKER, broker_contact: BROKER_CONTACT,
          note: "Haftpflicht zur Vollkasko (Leasing-Vorgabe: beide Bausteine beim selben Versicherungsjahr).",
        }),
      );
      addPremium(pid(`comp:${v.plate_number}`), `comp:${v.plate_number}:0`, start, 36.4, "month", "Vertragsbeginn");
      addPremium(pid(`comp:${v.plate_number}`), `comp:${v.plate_number}:1`, addMonthsClamped(start, 12), 39.9, "month", "Beitragsanpassung zur Verlängerung");
      addFile(pid(`comp:${v.plate_number}`), `comp:${v.plate_number}:schein`, `Versicherungsschein VS-H-${4800 + i}-${ctx.today.slice(0, 4)}`, "HUK-COBURG · Kfz-Haftpflicht", [v.plate_number], "versicherungsschein.pdf");
    }
  }

  for (const { id, patch } of vehiclePatches) await patchPolicy(id, patch);

  // ── 5. Вставка своих строк (в каждой пачке — один набор ключей) ──
  await insertRows(admin, "insurance_policies", [...newPolicies, ...newVehiclePolicies], "insurance own policies");
  count("insurance_policies", newPolicies.length + newVehiclePolicies.length);
  await insertRows(admin, "insurance_premiums", premiumRows, "insurance premiums");
  count("insurance_premiums", premiumRows.length);
  await insertRows(admin, "insurance_files", fileRows, "insurance files");
  count("insurance_files", fileRows.length);
  await uploadInsuranceFiles(admin, pdfs);

  // ── 6. Сверка: что в итоге показывает модуль ──
  const finalPolicies = (await must(
    admin
      .from("insurance_policies")
      .select("id, scope, kind, expires_on, main_due_on, notice_months, status, coverage_amount, required_coverage, vehicle_id")
      .eq("organization_id", org)
      .limit(1000),
    "insurance final",
  )) as Array<{ id: string; scope: string; kind: string; expires_on: string | null; main_due_on: string | null; notice_months: number | null; status: "active" | "cancelled" | "expired"; coverage_amount: number | null; required_coverage: number | null; vehicle_id: string | null }>;
  const statuses: Record<string, number> = { active: 0, expired: 0, cancelled: 0, expiring_soon: 0, notice_soon: 0, overdue_unrenewed: 0, coverage_short: 0 };
  let red = 0;
  let yellow = 0;
  for (const p of finalPolicies) {
    if (p.scope === "vehicle" && p.vehicle_id && !fleetIds.has(p.vehicle_id)) continue;
    const shown = displayStatus(p, ctx.today);
    statuses[shown] += 1;
    if (p.required_coverage != null && p.coverage_amount != null && p.coverage_amount < p.required_coverage) statuses.coverage_short += 1;
    if (p.status === "active" && shown === "expired") statuses.overdue_unrenewed += 1;
    for (const d of policyDeadlines(p, ctx.today)) {
      if (d.kind === "expiry" && d.severity === "yellow") statuses.expiring_soon += 1;
      if (d.kind === "notice") statuses.notice_soon += 1;
      if (d.severity === "red") red += 1;
      else yellow += 1;
    }
  }
  notes.push(`напоминания страховок в колокольчике: красных ${red}, жёлтых ${yellow}`);
  return { rows, statuses, notes };
}
