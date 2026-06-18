import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getFuelReport } from "@/lib/fuel/query";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "fuel"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const rows = await getFuelReport(session.organization.id);
  const header = [
    "Fahrzeug",
    "Kennzeichen",
    "Monat",
    "Kilometerstand",
    "km",
    "Liter",
    "L/100km",
    "Delta%",
    "Warnung",
  ];
  const lines = [header.join(";")];
  for (const r of rows) {
    lines.push(
      [
        r.fleetNumber,
        r.plateNumber,
        r.periodMonth.slice(0, 7),
        r.odometer,
        r.km ?? "",
        r.liters.toFixed(2),
        r.lPer100 != null ? r.lPer100.toFixed(1) : "",
        r.trend ? r.trend.deltaPct.toFixed(1) : "",
        r.anomaly ? "!" : "",
      ].join(";"),
    );
  }
  // BOM so Excel detects UTF-8; CRLF + ";" for German Excel locale.
  const csv = "﻿" + lines.join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="fuel-report.csv"',
    },
  });
}
