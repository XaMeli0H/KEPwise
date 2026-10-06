"use client";

// Подписи под протоколом (спек 6.3, п. 4): каждый считавший (Zähler) и
// руководитель (Aufnahmeleiter). Подписать можно на телефоне руководителя —
// он выбирает, за кого подпись, и передаёт телефон (`captured_by` ставит база).
// Считающий не может — «Unterschrift nicht möglich» с причиной. Подпись не того
// человека — «Отменить подпись» с причиной. Подпись считающего устаревает, если
// после неё он отметил ещё что-то; руководитель, считавший один, подписывает
// один раз за обе роли (так и в базе).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatShortDateTime } from "@/lib/i18n/datetime";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { markSignatureUnable, signCount, voidSignature } from "@/lib/actions/inventory-counts";
import { counterSignaturesFresh, type EntryLite, type SignatureLite, type SignatureState } from "@/lib/inventory/count-logic";
import { SignaturePad } from "@/components/fleet/signature-pad";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { CountSheet } from "@/components/inventory/count-sheet";
import type { SignatureRole, SignatureStatus } from "@/types/inventory";

export interface SignatureView {
  id: string;
  role: SignatureRole;
  status: SignatureStatus;
  signerUserId: string | null;
  signerName: string;
  signedAt: string | null;
  unableReason: string | null;
  voidReason: string | null;
  createdAt: string;
}

type Sheet =
  | { kind: "sign"; role: SignatureRole; userId: string; name: string }
  | { kind: "unable"; userId: string | null; name: string }
  | { kind: "void"; sig: SignatureView }
  | null;

const STATE_TONE: Record<SignatureState, string> = {
  signed: "text-success",
  unable: "text-muted-foreground",
  stale: "text-warning",
  missing: "text-danger",
};

export function CountSignatures({
  countId,
  canEdit,
  me,
  counters,
  signatures,
  entries,
  tz,
}: {
  countId: string;
  canEdit: boolean;
  /** Часовой пояс фирмы — время подписей. */
  tz: string | null;
  /** Кто держит телефон — он и подписывает как руководитель. */
  me: { userId: string; name: string };
  counters: { userId: string | null; name: string }[];
  signatures: SignatureView[];
  entries: EntryLite[];
}) {
  const { locale, t, tf } = useI18n();
  const [sheet, setSheet] = useState<Sheet>(null);

  const lite: SignatureLite[] = signatures.map((s) => ({
    role: s.role,
    status: s.status,
    signer_user_id: s.signerUserId,
    signer_name: s.signerName,
    signed_at: s.signedAt,
  }));
  const states = new Map(counterSignaturesFresh(entries, lite).map((c) => [c.userId, c.state]));
  const live = signatures.filter((s) => s.status !== "voided");
  const voided = signatures.filter((s) => s.status === "voided");
  const leaderSigs = live.filter((s) => s.role === "leader");
  const keyOf = (userId: string | null, name: string) => userId ?? `name:${name}`;

  const stateText = (state: SignatureState, mine: SignatureView[]) => {
    if (state === "signed") {
      const s = mine.find((x) => x.status === "signed");
      return tf("invSigStateSigned", { date: formatShortDateTime(s?.signedAt ?? null, tz, locale) });
    }
    if (state === "unable") {
      const s = mine.find((x) => x.status === "unable");
      return tf("invSigStateUnable", { reason: s?.unableReason ?? "" });
    }
    return t(state === "stale" ? "invSigStateStale" : "invSigStateMissing");
  };

  const sigLine = (s: SignatureView) => (
    <li key={s.id} className="flex items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 text-muted-foreground">
        {s.status === "unable"
          ? tf("invSigStateUnable", { reason: s.unableReason ?? "" })
          : `${s.signerName} · ${tf("invSigStateSigned", { date: formatShortDateTime(s.signedAt, tz, locale) })}`}
      </span>
      {canEdit && (
        <button type="button" onClick={() => setSheet({ kind: "void", sig: s })} className="shrink-0 text-danger underline">
          {t("invSigVoid")}
        </button>
      )}
    </li>
  );

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t("invSigTitle")}</h2>
      <div className="grid gap-2 lg:grid-cols-2">
        {/* Zähler */}
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">{t("invSigCounter")}</p>
          {counters.length === 0 && <p className="text-sm text-muted-foreground">{t("invSigNoCounters")}</p>}
          <ul className="space-y-3">
            {counters.map((c) => {
              const key = keyOf(c.userId, c.name);
              const state = states.get(key) ?? "missing";
              const mine = live.filter(
                (s) => s.role === "counter" && keyOf(s.signerUserId, s.signerName) === key,
              );
              return (
                <li key={key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{c.name}</span>
                    <span className={`text-xs ${STATE_TONE[state]}`}>{stateText(state, mine)}</span>
                  </div>
                  {mine.length > 0 && <ul className="space-y-0.5">{mine.map(sigLine)}</ul>}
                  {canEdit && state !== "signed" && (
                    <div className="flex flex-wrap gap-2">
                      {c.userId ? (
                        <button
                          type="button"
                          onClick={() => setSheet({ kind: "sign", role: "counter", userId: c.userId!, name: c.name })}
                          className="min-h-10 rounded-lg bg-accent px-3 text-sm font-medium text-accent-foreground"
                        >
                          {t("invSigSign")}
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t("invSigDeletedAccount")}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setSheet({ kind: "unable", userId: c.userId, name: c.name })}
                        className="min-h-10 rounded-lg border border-border px-3 text-sm"
                      >
                        {t("invSigUnable")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {/* Aufnahmeleiter */}
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">{t("invSigLeader")}</p>
          {leaderSigs.length > 0 ? (
            <ul className="space-y-0.5">{leaderSigs.map(sigLine)}</ul>
          ) : (
            <p className="text-xs text-danger">{t("invSigStateMissing")}</p>
          )}
          {canEdit && (
            <>
              <p className="text-xs text-muted-foreground">{t("invSigLeaderSelf")}</p>
              <button
                type="button"
                onClick={() => setSheet({ kind: "sign", role: "leader", userId: me.userId, name: me.name })}
                className="min-h-10 rounded-lg bg-accent px-3 text-sm font-medium text-accent-foreground"
              >
                {t("invSigSign")}
              </button>
            </>
          )}
        </div>
      </div>

      {voided.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {t("invSigVoid")} · {voided.length}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {voided.map((s) => (
              <li key={s.id} className="line-through">
                {t(s.role === "leader" ? "invSigLeader" : "invSigCounter")}: {s.signerName}
                {s.voidReason && s.voidReason !== "superseded" ? ` — ${s.voidReason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}

      {sheet && (
        <CountSheet
          title={
            sheet.kind === "sign"
              ? tf("invSigSignFor", { name: sheet.name })
              : sheet.kind === "unable"
                ? t("invSigUnable")
                : t("invSigVoid")
          }
          onClose={() => setSheet(null)}
        >
          {sheet.kind === "sign" && (
            <SignForm countId={countId} sheet={sheet} isMe={sheet.userId === me.userId} onDone={() => setSheet(null)} />
          )}
          {sheet.kind === "unable" && <UnableForm countId={countId} sheet={sheet} onDone={() => setSheet(null)} />}
          {sheet.kind === "void" && <VoidForm sig={sheet.sig} onDone={() => setSheet(null)} />}
        </CountSheet>
      )}
    </section>
  );
}

function SignForm({
  countId,
  sheet,
  isMe,
  onDone,
}: {
  countId: string;
  sheet: { role: SignatureRole; userId: string; name: string };
  isMe: boolean;
  onDone: () => void;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!signature) {
      setError(t("invSigDrawFirst"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await signCount(countId, sheet.role, sheet.userId, sheet.name, signature);
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      {(sheet.role === "leader" || !isMe) && (
        <p className="text-sm text-muted-foreground">
          {sheet.role === "leader" ? t("invSigLeaderSelf") : tf("invSigHandOver", { name: sheet.name })}
        </p>
      )}
      <SignaturePad value={signature} onChange={setSignature} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invSigSave")} disabled={!signature} />
    </form>
  );
}

function UnableForm({
  countId,
  sheet,
  onDone,
}: {
  countId: string;
  sheet: { userId: string | null; name: string };
  onDone: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await markSignatureUnable(countId, sheet.userId, sheet.name, reason.trim());
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm font-medium">{sheet.name}</p>
      <p className="text-sm text-muted-foreground">{t("invSigUnableHint")}</p>
      <label className={sheetLabel}>
        {t("invReviewColReason")}
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invSigUnable")} />
    </form>
  );
}

function VoidForm({ sig, onDone }: { sig: SignatureView; onDone: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await voidSignature(sig.id, reason.trim());
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm font-medium">
        {t(sig.role === "leader" ? "invSigLeader" : "invSigCounter")}: {sig.signerName}
      </p>
      <p className="text-sm text-muted-foreground">{t("invSigVoidHint")}</p>
      <label className={sheetLabel}>
        {t("invReviewColReason")}
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invSigVoid")} tone="danger" />
    </form>
  );
}
