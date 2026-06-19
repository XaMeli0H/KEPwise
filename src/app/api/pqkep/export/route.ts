import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getPqKepSummary } from "@/lib/pqkep/query";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "compliance"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const s = await getPqKepSummary(session.organization.id);
  const lines = [
    "Abschnitt;Kennzahl;Wert",
    `Fahrzeuge;Gesamt;${s.vehicles.total}`,
    `Fahrzeuge;<=3.5t (N1+M1);${s.vehicles.underThreshold}`,
    `Fahrzeuge;>3.5t (N2+N3);${s.vehicles.over}`,
    `Fahrzeuge;N1;${s.vehicles.byClass.N1}`,
    `Fahrzeuge;N2;${s.vehicles.byClass.N2}`,
    `Fahrzeuge;N3;${s.vehicles.byClass.N3}`,
    `Fahrzeuge;M1;${s.vehicles.byClass.M1}`,
    `Mitarbeiter;Gesamt;${s.employees.total}`,
    `Mitarbeiter;Vollzeit;${s.employees.byType.full_time}`,
    `Mitarbeiter;Teilzeit;${s.employees.byType.part_time}`,
    `Mitarbeiter;Minijob;${s.employees.byType.mini_job}`,
    `Mitarbeiter;Unbekannt;${s.employees.byType.unknown}`,
    `Fahrer;Gesamt;${s.drivers.total}`,
    `Fahrer;Mit Ausweis;${s.drivers.withAusweis}`,
    `Fahrer;Ohne gueltigen Ausweis;${s.drivers.missing.length}`,
  ];
  for (const d of s.drivers.missing) {
    lines.push(`Fahrer ohne Ausweis;${d.name.replace(/[\r\n;]+/g, " ")};${d.reason}`);
  }
  const csv = "﻿" + lines.join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="pqkep-report.csv"',
    },
  });
}
