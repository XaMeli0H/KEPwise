// src/lib/import/ai.ts — ask Claude to classify and structure raw file content.
// Файл может содержать НЕСКОЛЬКО сущностей сразу (вкладки Excel): машины,
// сотрудники, заправки, отпуска, повреждения — модель заполняет все разделы.
import type Anthropic from "@anthropic-ai/sdk";
import { aiModelId, aiOrgConfigured, createOrgAiClient } from "@/lib/ai/client";
import { sketchForView } from "@/components/fleet/van-sketch/paths";
import { zoneLabelKey } from "@/lib/fleet/damage-marks";
import type { ExtractedPart } from "./extract";
import type { ImportHint } from "./schema";
import type {
  AnalyzeResult,
  VehicleCandidate,
  EmployeeCandidate,
  FuelCandidate,
  LeaveCandidate,
  DamageCandidate,
} from "./schema";
import type { VehicleClass, VehicleFuelType } from "@/types/database";
import type {
  DamageSeverity,
  DamageType,
  VehicleView,
} from "@/types/vehicle-inspection";

// Импорт — редкая операция онбординга: качество важнее цены, поэтому Opus.
import { getFeatureModel } from "@/lib/ai/feature-models";

/** Ключ ищется по цепочке: ключ организации → кабинет владельца → env. */
export async function importConfigured(organizationId: string): Promise<boolean> {
  return aiOrgConfigured(organizationId);
}

const VIEWS: VehicleView[] = ["front", "rear", "left", "right", "top"];

function zoneCatalog(): string {
  return VIEWS.map((view) => {
    const zones = sketchForView(view)
      .data.panels.map((p) => p.id)
      .join(", ");
    return `- view "${view}": [${zones}]`;
  }).join("\n");
}

const TOOL: Anthropic.Tool = {
  name: "report_data",
  description:
    "Report ALL structured fleet data found in the uploaded file. The file may " +
    "contain several entity types at once (e.g. Excel sheets) — fill every " +
    "matching array; leave arrays with no data empty.",
  input_schema: {
    type: "object",
    properties: {
      confidence: { type: "number", description: "0..1 overall confidence" },
      notes: {
        type: "string",
        description:
          "Short note about assumptions, skipped columns or problems (in the file's language)",
      },
      vehicles: {
        type: "array",
        items: {
          type: "object",
          properties: {
            fleet_number: { type: "string", description: "Internal/yard number" },
            plate_number: { type: "string", description: "License plate" },
            vin: { type: "string" },
            make: { type: "string" },
            model: { type: "string" },
            vehicle_class: { type: "string", enum: ["N1", "N2", "N3", "M1", "other"] },
            fuel_type: { type: "string", enum: ["diesel", "petrol", "electric"] },
            year: { type: "integer" },
            current_odometer: { type: "number" },
            avg_fuel_consumption: { type: "number", description: "L/100km rated" },
            warranty_until: { type: "string", description: "YYYY-MM-DD, dealer warranty until" },
            trim: { type: "string", description: "trim / generation / facelift, e.g. L2H2" },
            tuv_until: { type: "string", description: "TÜV/HU valid until, YYYY-MM-DD" },
            driver_ref: { type: "string", description: "Assigned driver name or code" },
            tour_number: { type: "string", description: "Tour/route number" },
            // Ёмкости и нормы по продуктам (157: adblue_tank_liters, battery_kwh,
            // avg_kwh_consumption, avg_adblue_consumption) сюда намеренно не идут —
            // как и tank_liters выше, это паспортные данные машины, для которых у
            // произвольного файла нет надёжного источника; их заполняет только
            // шаблонный импорт (template-schema.ts) или карточка.
          },
        },
      },
      employees: {
        type: "array",
        items: {
          type: "object",
          properties: {
            full_name: { type: "string" },
            employee_code: { type: "string" },
            phone: { type: "string" },
            email: { type: "string" },
            employed_since: { type: "string", description: "YYYY-MM-DD, начало рабочего контракта" },
            internship_started_on: { type: "string", description: "YYYY-MM-DD, начало практики/стажировки (Praktikum)" },
            employment_type: {
              type: "string",
              enum: ["full_time", "part_time", "mini_job", "unknown"],
            },
            licence_categories: {
              type: "string",
              description: "Driving licence classes, EU (B, BE, C1, C1E, C, CE, D…), comma separated",
            },
            licence_country: {
              type: "string",
              description: "Country that issued the licence, ISO 3166-1 alpha-2 (DE, RO, PL…)",
            },
            children_count: { type: "number", description: "Number of children" },
            vehicle_ref: { type: "string", description: "Assigned vehicle plate/number" },
            // Анкета (215). Адрес одной ячейкой — `address` (разберём сами,
            // splitAddressLine); тремя колонками — address_street/…_postal_code/…_city.
            address: { type: "string", description: "Full address in ONE cell (street, PLZ, town) — only if the file keeps it in one cell" },
            address_street: { type: "string", description: "Street and house number, when the file has a separate column" },
            address_postal_code: { type: "string", description: "Postal code (PLZ), when the file has a separate column" },
            address_city: { type: "string", description: "Town/city (Ort), when the file has a separate column" },
            birth_date: { type: "string", description: "YYYY-MM-DD" },
            birth_name: { type: "string", description: "Birth name (Geburtsname), if given" },
            birth_place: { type: "string", description: "Place/country of birth (Geburtsort)" },
            gender: { type: "string", enum: ["m", "w", "d"], description: "m = male, w = female (weiblich), d = diverse" },
            nationality: { type: "string", description: "Citizenship (Staatsangehörigkeit), ISO 3166-1 alpha-2 (DE, RO, PL…)" },
            weekly_hours: { type: "number", description: "Contracted working hours per week" },
            probation: { type: "boolean", description: "Probation period (Probezeit) agreed" },
            probation_months: { type: "number", description: "Probation length in months (1–6)" },
            other_employment: { type: "boolean", description: "Has another job (weitere Beschäftigung)" },
            other_employment_marginal: { type: "boolean", description: "That other job is a Minijob (geringfügig)" },
          },
        },
      },
      fuel: {
        type: "array",
        items: {
          type: "object",
          properties: {
            vehicle_ref: { type: "string", description: "Plate or fleet number" },
            period_month: {
              type: "string",
              description: "Month YYYY-MM (derive from fill date if daily rows)",
            },
            odometer: { type: "number", description: "End-of-month odometer if present" },
            liters: { type: "number" },
          },
        },
      },
      leaves: {
        type: "array",
        items: {
          type: "object",
          properties: {
            employee_ref: { type: "string", description: "Employee name or code" },
            starts_on: { type: "string", description: "YYYY-MM-DD" },
            ends_on: { type: "string", description: "YYYY-MM-DD" },
            leave_type: { type: "string", enum: ["vacation", "unpaid", "other"] },
            note: { type: "string", description: "e.g. approver, comments" },
          },
        },
      },
      damages: {
        type: "array",
        items: {
          type: "object",
          properties: {
            vehicle_ref: { type: "string" },
            description: { type: "string", description: "Original damage description" },
            damage_type: {
              type: "string",
              enum: ["scratch", "dent", "chip", "glass_crack", "rust", "other"],
            },
            view: { type: "string", enum: ["front", "rear", "left", "right", "top"] },
            zone_id: {
              type: "string",
              description: "Zone id from the catalog for the chosen view",
            },
            severity: { type: "string", enum: ["light", "medium", "severe"] },
            driver_ref: { type: "string", description: "Responsible driver" },
            noted_on: { type: "string", description: "YYYY-MM-DD" },
            resolved: { type: "boolean" },
          },
        },
      },
    },
    required: ["confidence", "notes", "vehicles", "employees", "fuel", "leaves", "damages"],
  },
};

function systemPrompt(): string {
  return `You ingest messy fleet/logistics files for a German delivery company. Files may contain SEVERAL data sets at once (Excel sheets are marked "# Sheet: <name>"). Map every sheet/section to the matching entity array:

- vehicles: fleet_number, plate_number, vin, make, model, vehicle_class (N1/N2/N3/M1; vans ≤3.5t usually N1), fuel_type, year, current_odometer (km), avg_fuel_consumption (L/100km), warranty_until, tuv_until (TÜV/HU/ITP date), driver_ref (assigned driver), tour_number.
- employees/drivers: full_name, employee_code, phone, email, employed_since, employment_type (unbefristet/nedeterminat → unknown unless hours stated; Vollzeit → full_time; Teilzeit → part_time; Minijob → mini_job), licence_categories (EU classes like B, C1E), licence_country (ISO-2), children_count, vehicle_ref; Personalfragebogen fields when present: address (one cell) or address_street/address_postal_code/address_city, birth_date, birth_name, birth_place, gender (m/w/d), nationality (ISO-2), weekly_hours, probation, probation_months, other_employment, other_employment_marginal.
- fuel: monthly per-vehicle totals. If the file lists individual fills with dates, aggregate them: one row per vehicle per month, liters = sum of that month's fills, period_month = YYYY-MM. Include odometer only if the file has end-of-month km.
- leaves: employee_ref, starts_on, ends_on, leave_type (annual/vacation → vacation; unbezahlt/unpaid → unpaid; else other), note (put approver etc. here).
- damages: body damage records. Map the free-text location to the van sketch catalog — pick the best view and zone_id EXACTLY from:
${zoneCatalog()}
  damage_type: scratch (Kratzer/zgârietură), dent (Delle/adâncitură), chip (Steinschlag), glass_crack, rust, else other. Keep the original text in description. resolved=true only if explicitly marked done.

Rules:
- Headers may be in German/Russian/Romanian/English/Turkish/Polish, any order.
- Normalize: numbers plain (strip units, ',' or '.' decimals), dates to YYYY-MM-DD, months to YYYY-MM, plates uppercased without spaces.
- Skip header/total/empty rows. Never invent values — omit unknown fields.
- Mention in notes any columns you could not map (e.g. fuel card, clothing size, cost €).
- Always call report_data.`;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number") return String(v);
  return undefined;
}

function pick<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  const s = str(v);
  return s && (allowed as readonly string[]).includes(s) ? (s as T) : undefined;
}

function dateStr(v: unknown): string | undefined {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined;
}

const CLASSES: VehicleClass[] = ["N1", "N2", "N3", "M1", "other"];
const FUEL_TYPES: VehicleFuelType[] = ["diesel", "petrol", "electric"];
const DAMAGE_TYPES: DamageType[] = ["scratch", "dent", "chip", "glass_crack", "rust", "other"];
const SEVERITIES: DamageSeverity[] = ["light", "medium", "severe"];
const EMPLOYMENT = ["full_time", "part_time", "mini_job", "unknown"] as const;

const GENDERS = ["m", "w", "d"] as const;

function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

function ref(v: unknown): string | undefined {
  return str(v)?.toUpperCase().replace(/\s+/g, "");
}

function rows(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}

function normalize(raw: Record<string, unknown>): AnalyzeResult {
  const vehicles: VehicleCandidate[] = rows(raw.vehicles).map((r) => ({
    fleet_number: str(r.fleet_number),
    plate_number: ref(r.plate_number),
    vin: str(r.vin),
    make: str(r.make),
    model: str(r.model),
    vehicle_class: pick(r.vehicle_class, CLASSES),
    fuel_type: pick(r.fuel_type, FUEL_TYPES),
    year: num(r.year),
    current_odometer: num(r.current_odometer),
    avg_fuel_consumption: num(r.avg_fuel_consumption),
    warranty_until: dateStr(r.warranty_until),
    trim: str(r.trim),
    tuv_until: dateStr(r.tuv_until),
    driver_ref: str(r.driver_ref),
    tour_number: str(r.tour_number),
  }));

  const employees: EmployeeCandidate[] = rows(raw.employees).map((r) => ({
    full_name: str(r.full_name),
    employee_code: str(r.employee_code),
    phone: str(r.phone),
    email: str(r.email),
    employed_since: dateStr(r.employed_since),
    internship_started_on: dateStr(r.internship_started_on),
    employment_type: pick(r.employment_type, EMPLOYMENT),
    licence_categories: str(r.licence_categories),
    licence_country: str(r.licence_country),
    children_count: num(r.children_count),
    vehicle_ref: ref(r.vehicle_ref),
    // Анкета (215): значения приведёт запись (normalizePersonnelFields), адрес
    // одной строкой разберёт splitAddressLine — как старую колонку шаблона.
    address: str(r.address),
    address_street: str(r.address_street),
    address_postal_code: str(r.address_postal_code),
    address_city: str(r.address_city),
    birth_date: dateStr(r.birth_date),
    birth_name: str(r.birth_name),
    birth_place: str(r.birth_place),
    gender: pick(r.gender, GENDERS),
    nationality: str(r.nationality),
    weekly_hours: num(r.weekly_hours),
    probation: bool(r.probation),
    probation_months: num(r.probation_months),
    other_employment: bool(r.other_employment),
    other_employment_marginal: bool(r.other_employment_marginal),
  }));

  const fuel: FuelCandidate[] = rows(raw.fuel).map((r) => ({
    vehicle_ref: ref(r.vehicle_ref),
    period_month: str(r.period_month)?.slice(0, 7),
    odometer: num(r.odometer),
    liters: num(r.liters),
  }));

  const leaves: LeaveCandidate[] = rows(raw.leaves).map((r) => ({
    employee_ref: str(r.employee_ref),
    starts_on: dateStr(r.starts_on),
    ends_on: dateStr(r.ends_on),
    leave_type: pick(r.leave_type, ["vacation", "unpaid", "other"] as const),
    note: str(r.note),
  }));

  const damages: DamageCandidate[] = rows(raw.damages).map((r) => {
    const view = pick(r.view, VIEWS);
    const zoneId = str(r.zone_id);
    // Зона обязана существовать в каталоге выбранного вида, иначе отбрасываем пару
    const zoneOk = view && zoneId ? zoneLabelKey(view, zoneId) != null : false;
    return {
      vehicle_ref: ref(r.vehicle_ref),
      description: str(r.description),
      damage_type: pick(r.damage_type, DAMAGE_TYPES) ?? "other",
      view: zoneOk ? view : undefined,
      zone_id: zoneOk ? zoneId : undefined,
      severity: pick(r.severity, SEVERITIES),
      driver_ref: str(r.driver_ref),
      noted_on: dateStr(r.noted_on),
      resolved: r.resolved === true,
    };
  });

  return {
    confidence: typeof raw.confidence === "number" ? raw.confidence : 0,
    notes: str(raw.notes) ?? "",
    vehicles,
    employees,
    // Топливные карты приходят только из нашего шаблона (детерминированный
    // разбор); у ИИ-ветки для них нет ни схемы, ни надёжного источника.
    cards: [],
    fuel,
    leaves,
    damages,
    // «Инвентарь» — тоже только шаблоном (225): номер и вид вещи угадывать нельзя.
    inventory: [],
  };
}

export interface ImportTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/**
 * Человек сказал, что в файле. Без этого модель выбирает корзину сама, и файл
 * «фамилии + даты» одинаково похож на список сотрудников с датой приёма и на
 * отпуска — 14.09 отпускной файл так и загрузился «пальцем в небо».
 */
function hintText(hint: ImportHint): string {
  const base = `The user states this file contains ONLY "${hint}". Put every data row into the "${hint}" array and leave all other arrays EMPTY, even if a row looks like something else.`;
  if (hint === "leaves") {
    return `${base}
Leave-file specifics: names may be written "Last First" or "First Last" — copy them as written into employee_ref. A year/month grid (rows = people, columns = days, cells marked U/Urlaub/X/K) means one leave per contiguous run of marked days: starts_on = first marked day, ends_on = last; K/Krank runs are NOT leaves — skip them and mention in notes. If only a start and a number of days is given, compute ends_on.`;
  }
  return base;
}

export async function analyze(
  parts: ExtractedPart[],
  organizationId: string,
  hint?: ImportHint | null,
): Promise<AnalyzeResult & { tokens: ImportTokenUsage; model: string }> {
  // Выключатель фирмы и провайдер проверяет фабрика (216).
  const client = await createOrgAiClient(organizationId);

  // Несколько файлов = несколько блоков одного сообщения; каждый подписан
  // именем файла, чтобы модель понимала границы источников.
  const userContent: Anthropic.ContentBlockParam[] = [];
  for (const part of parts) {
    if (part.kind === "text") {
      userContent.push({ type: "text", text: `# File: ${part.name}\n${part.text}` });
    } else if (part.kind === "pdf") {
      userContent.push({ type: "text", text: `# File: ${part.name}` });
      userContent.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: part.base64 },
      });
    } else {
      userContent.push({ type: "text", text: `# File: ${part.name}` });
      userContent.push({
        type: "image",
        source: {
          type: "base64",
          media_type: part.mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
          data: part.base64,
        },
      });
    }
  }
  if (hint) userContent.push({ type: "text", text: hintText(hint) });
  userContent.push({ type: "text", text: "Extract the data from all files and call report_data." });

  const model = await getFeatureModel("import");
  const msg = await client.messages.create({
    model: aiModelId(model),
    max_tokens: 16000,
    system: systemPrompt(),
    tools: [TOOL],
    tool_choice: { type: "tool", name: "report_data" },
    messages: [{ role: "user", content: userContent }],
  });

  const block = msg.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error("Model did not return structured data");
  }
  return {
    ...normalize(block.input as Record<string, unknown>),
    model,
    tokens: {
      inputTokens: msg.usage?.input_tokens ?? 0,
      outputTokens: msg.usage?.output_tokens ?? 0,
      cacheReadTokens: msg.usage?.cache_read_input_tokens ?? 0,
      cacheCreationTokens: msg.usage?.cache_creation_input_tokens ?? 0,
    },
  };
}
