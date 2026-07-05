import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { detectKind, extract } from "@/lib/import/extract";
import { analyze, importConfigured } from "@/lib/import/ai";

export const maxDuration = 60;

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) &&
      !hasModuleAccess(session, "fleet") &&
      !hasModuleAccess(session, "fuel"))
  ) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (!(await importConfigured(session.organization.id))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "no_file" }, { status: 400 });
  }

  const kind = detectKind(file.name, file.type);
  if (kind === "unsupported") {
    return Response.json({ error: "unsupported" }, { status: 415 });
  }

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const content = await extract(buf, kind);
    const result = await analyze(content, session.organization.id);
    return Response.json(result);
  } catch (e) {
    return Response.json(
      { error: "analyze_failed", detail: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
