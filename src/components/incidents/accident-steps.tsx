"use client";

// Шаги ДТП на карточке: место → вторая сторона → свидетели → полиция и
// описание → фото → повреждения → подписи → Unfallbericht (спек § 5.2; шаг
// «Фото» — 26.09, миграция 185).
//
// ГЛАВНОЕ ПРАВИЛО. Каждый блок — своя форма, своя кнопка и своя отметка
// «Сохранено». Переход к следующему шагу НЕ требует заполненного предыдущего:
// наезд на столб — это ДТП без второй стороны и без свидетелей, и экран,
// который держит человека на пустой графе, заставляет его врать записи
// (спек § 7). «Сохранить всё в конце» на обочине означает «потерять всё».
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ. Вторая сторона и свидетели — люди, которые в
// фирме не работают и согласия не давали. Под заголовком обоих блоков стоит
// тихая строка о том, зачем эти данные и кто их увидит: обещать на экране
// больше, чем написано в реестре обработки, нельзя.
//
// Блоки «фото», «повреждения» и «Собрать Unfallbericht» приходят СЛОТАМИ: они
// читают свои данные на сервере, а порядок шагов один и живёт здесь.
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import {
  signAccident,
  updateAccidentCircumstances,
  updateAccidentParty,
  updateAccidentPlace,
  updateAccidentWitnesses,
} from "@/lib/actions/accidents";
import { ACCIDENT_ROLE_KEY } from "@/lib/incidents/accident-labels";
import { AccidentPlace, type TrackerSource } from "@/components/incidents/accident-place";
import { SignaturePad } from "@/components/fleet/signature-pad";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import type { AccidentSignatureRole, Witness } from "@/types/database";

/** Шаг из адреса: `?step=party`. Неизвестное значение просто ничего не выделяет. */
export type AccidentStepKey =
  | "place"
  | "party"
  | "witnesses"
  | "circumstances"
  | "photos"
  | "damage"
  | "signatures"
  | "report";

export interface AccidentStepsValues {
  id: string;
  locationText: string;
  lat: number | null;
  lng: number | null;
  otherName: string;
  otherAddress: string;
  otherInsurer: string;
  otherPolicyNumber: string;
  otherMake: string;
  otherPlate: string;
  witnesses: Witness[];
  description: string;
  policeCalled: boolean;
  policeCaseNumber: string;
}

/** Подпись, как её показывает карточка: время уже приведено к поясу фирмы. */
export interface AccidentSignatureView {
  role: AccidentSignatureRole;
  signerName: string;
  signedAtLabel: string;
}

/** Одна отметка «Сохранено» и один текст ошибки на блок. */
function useBlockSave() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  /**
   * Для блоков-форм: React сам держит «идёт отправка», пока не разрешится этот
   * промис, — на нём стоит спиннер SubmitButton и защита от двойного нажатия.
   */
  const submit = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      setSaved(true);
      router.refresh();
    } catch (e) {
      // Прошлая удачная отметка рядом с новой ошибкой прочитается как «всё же
      // сохранилось» — гасим её вместе с показом причины.
      setSaved(false);
      setError(errorCode(e) ?? "error");
    }
  };

  /** Для блоков без формы (свидетели, подпись): кнопка вне <form>. */
  const run = (fn: () => Promise<void>) => {
    startTransition(() => submit(fn));
  };

  return { error, saved, pending, run, submit };
}

/** Отметка «Сохранено ✓» и строка отказа — одинаково во всех блоках. */
function BlockFooter({ saved, error }: { saved: boolean; error: string | null }) {
  const { t, tError } = useI18n();
  return (
    <>
      {saved && !error && <span className="text-xs text-muted-foreground">{t("accSaved")} ✓</span>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
    </>
  );
}

/**
 * Рамка шага. Активный подсвечен и к нему уводит `?step=…` — ссылка на шаг
 * пересылается коллеге в конторе как есть.
 *
 * Экспортируется ради слотов «повреждения» и «Unfallbericht»: они читают свои
 * данные на сервере, но должны выглядеть и якориться так же, как остальные
 * шаги, — иначе два блока из семи выпадут из порядка и из ссылок.
 */
export function StepCard({
  step,
  active,
  title,
  privacy,
  children,
}: {
  step: AccidentStepKey;
  active: boolean;
  title: string;
  privacy?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`step-${step}`}
      className={`scroll-mt-20 space-y-3 rounded-2xl bg-card p-4 shadow-sm ${
        active ? "ring-2 ring-blue-500" : ""
      }`}
    >
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {privacy && <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{privacy}</p>}
      </div>
      {children}
    </section>
  );
}

export function AccidentSteps({
  accident,
  signatures,
  step,
  canEdit,
  signaturesDisabledReason,
  photosBlock,
  damageBlock,
  reportBlock,
  tracker,
}: {
  accident: AccidentStepsValues;
  /** Место из трекера KEPgeo (30.09): машина и момент ДТП этой карточки. */
  tracker?: TrackerSource;
  signatures: AccidentSignatureView[];
  /** Текущий шаг из адреса; пусто — карточка просто показывает все блоки. */
  step?: string;
  canEdit: boolean;
  /**
   * Почему подпись пока не берут — ключ отказа (открытый шаг «Фото» или
   * «Повреждения»). Задан — кнопка подписи выключена и причина стоит РЯДОМ с
   * ней, а не прилетает отказом после нажатия. Остальные блоки это не трогает:
   * место и вторую сторону человек дозаполняет в любом порядке.
   */
  signaturesDisabledReason?: string | null;
  /** Блок «фото» (185): снимки ДТП, ссылки подписывает сервер. */
  photosBlock?: ReactNode;
  /** Блок «повреждения»: связь с актами, читается на сервере. */
  damageBlock?: ReactNode;
  /** Блок «Собрать Unfallbericht». */
  reportBlock?: ReactNode;
}) {
  const { t, tError } = useI18n();
  const place = useBlockSave();
  const party = useBlockSave();
  const witness = useBlockSave();
  const circ = useBlockSave();
  const sign = useBlockSave();

  const [witnesses, setWitnesses] = useState<Witness[]>(accident.witnesses);
  const [policeCalled, setPoliceCalled] = useState(accident.policeCalled);
  const [signRole, setSignRole] = useState<AccidentSignatureRole>("driver");
  const [signerName, setSignerName] = useState("");
  const [signatureData, setSignatureData] = useState<string | null>(null);

  const isActive = (key: AccidentStepKey) => step === key;
  // К шагу из адреса подъезжаем один раз, на открытии: подсветка без прокрутки
  // на телефоне не видна вовсе — она уезжает за нижний край экрана.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!step || scrolled.current) return;
    scrolled.current = true;
    document.getElementById(`step-${step}`)?.scrollIntoView({ block: "start" });
  }, [step]);

  return (
    <div className="space-y-3">
      <StepCard step="place" active={isActive("place")} title={t("accPlace")}>
        <form
          action={(formData: FormData) => place.submit(() => updateAccidentPlace(accident.id, formData))}
          className="space-y-3"
        >
          <AccidentPlace
            initial={{
              locationText: accident.locationText,
              lat: accident.lat,
              lng: accident.lng,
            }}
            disabled={!canEdit}
            tracker={tracker}
          />
          {canEdit && <SubmitButton>{t("save")}</SubmitButton>}
          <BlockFooter saved={place.saved} error={place.error} />
        </form>
      </StepCard>

      <StepCard
        step="party"
        active={isActive("party")}
        title={t("accParty")}
        privacy={t("accPartyPrivacy")}
      >
        <form
          action={(formData: FormData) => party.submit(() => updateAccidentParty(accident.id, formData))}
          className="space-y-3"
        >
          <div>
            <Label htmlFor="other_name">{t("accOtherName")}</Label>
            <Input
              id="other_name"
              name="other_name"
              defaultValue={accident.otherName}
              disabled={!canEdit}
            />
          </div>
          <div>
            <Label htmlFor="other_address">{t("address")}</Label>
            <Input
              id="other_address"
              name="other_address"
              defaultValue={accident.otherAddress}
              disabled={!canEdit}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="other_insurer">{t("accOtherInsurer")}</Label>
              <Input
                id="other_insurer"
                name="other_insurer"
                defaultValue={accident.otherInsurer}
                disabled={!canEdit}
              />
            </div>
            <div>
              <Label htmlFor="other_policy_number">{t("accOtherPolicy")}</Label>
              <Input
                id="other_policy_number"
                name="other_policy_number"
                defaultValue={accident.otherPolicyNumber}
                disabled={!canEdit}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="other_make">{t("accOtherMake")}</Label>
              <Input
                id="other_make"
                name="other_make"
                defaultValue={accident.otherMake}
                disabled={!canEdit}
              />
            </div>
            <div>
              <Label htmlFor="other_plate">{t("accOtherPlate")}</Label>
              <Input
                id="other_plate"
                name="other_plate"
                defaultValue={accident.otherPlate}
                disabled={!canEdit}
              />
            </div>
          </div>
          {canEdit && <SubmitButton>{t("save")}</SubmitButton>}
          <BlockFooter saved={party.saved} error={party.error} />
        </form>
      </StepCard>

      <StepCard
        step="witnesses"
        active={isActive("witnesses")}
        title={t("accWitnesses")}
        privacy={t("accWitnessPrivacy")}
      >
        {witnesses.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("accWitnessNone")}</p>
        )}
        {witnesses.map((w, i) => (
          <div key={i} className="space-y-2 rounded-xl border border-border p-3">
            <div>
              <Label>{t("accWitnessName")}</Label>
              <Input
                value={w.name}
                disabled={!canEdit}
                aria-label={t("accWitnessName")}
                onChange={(e) =>
                  setWitnesses((prev) =>
                    prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                  )
                }
              />
            </div>
            <div>
              <Label>{t("accWitnessContact")}</Label>
              <Input
                value={w.contact}
                disabled={!canEdit}
                aria-label={t("accWitnessContact")}
                onChange={(e) =>
                  setWitnesses((prev) =>
                    prev.map((x, j) => (j === i ? { ...x, contact: e.target.value } : x)),
                  )
                }
              />
            </div>
            {canEdit && (
              <Button
                type="button"
                variant="secondary"
                disabled={witness.pending}
                onClick={() => setWitnesses((prev) => prev.filter((_, j) => j !== i))}
              >
                {t("delete")}
              </Button>
            )}
          </div>
        ))}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={witness.pending}
              onClick={() => setWitnesses((prev) => [...prev, { name: "", contact: "" }])}
            >
              {t("accWitnessAdd")}
            </Button>
            <Button
              type="button"
              loading={witness.pending}
              onClick={() => witness.run(() => updateAccidentWitnesses(accident.id, witnesses))}
            >
              {t("save")}
            </Button>
          </div>
        )}
        <BlockFooter saved={witness.saved} error={witness.error} />
      </StepCard>

      <StepCard step="circumstances" active={isActive("circumstances")} title={t("accCircumstances")}>
        <form
          action={(formData: FormData) =>
            circ.submit(() => updateAccidentCircumstances(accident.id, formData))
          }
          className="space-y-3"
        >
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              name="police_called"
              value="1"
              className="size-5 rounded"
              checked={policeCalled}
              disabled={!canEdit}
              onChange={(e) => setPoliceCalled(e.target.checked)}
            />
            {t("accPoliceCalled")}
          </label>
          {/* Номер дела показываем только при вызванной полиции: номер без
              вызова — след ошибки ввода, и сервер такую пару не примет. */}
          {policeCalled && (
            <div>
              <Label htmlFor="police_case_number">{t("accPoliceCase")}</Label>
              <Input
                id="police_case_number"
                name="police_case_number"
                defaultValue={accident.policeCaseNumber}
                disabled={!canEdit}
              />
            </div>
          )}
          <div>
            <Label htmlFor="description">{t("accDescription")}</Label>
            <textarea
              id="description"
              name="description"
              rows={4}
              defaultValue={accident.description}
              disabled={!canEdit}
              className="w-full rounded-xl border border-border bg-card p-3 text-sm outline-none ring-blue-500 focus:ring-2"
            />
          </div>
          {canEdit && <SubmitButton>{t("save")}</SubmitButton>}
          <BlockFooter saved={circ.saved} error={circ.error} />
        </form>
      </StepCard>

      {photosBlock}

      {damageBlock}

      <StepCard step="signatures" active={isActive("signatures")} title={t("accSignatures")}>
        {(["driver", "other_party"] as AccidentSignatureRole[]).map((role) => {
          const last = signatures.find((s) => s.role === role);
          return (
            <div key={role} className="text-sm">
              <span className="font-medium">{t(ACCIDENT_ROLE_KEY[role])}: </span>
              {last ? (
                <span className="text-muted-foreground">
                  {last.signerName} · {last.signedAtLabel}
                </span>
              ) : (
                <span className="text-muted-foreground">{t("accSignNone")}</span>
              )}
            </div>
          );
        })}
        <p className="text-[11px] leading-snug text-muted-foreground">{t("accSignOtherLeft")}</p>

        {canEdit && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <div className="flex flex-wrap gap-2">
              {(["driver", "other_party"] as AccidentSignatureRole[]).map((role) => (
                <Button
                  key={role}
                  type="button"
                  variant={signRole === role ? "primary" : "secondary"}
                  disabled={sign.pending}
                  onClick={() => setSignRole(role)}
                >
                  {t(ACCIDENT_ROLE_KEY[role])}
                </Button>
              ))}
            </div>
            <div>
              <Label htmlFor="signer_name">{t("accSignerName")}</Label>
              <Input
                id="signer_name"
                value={signerName}
                disabled={sign.pending}
                onChange={(e) => setSignerName(e.target.value)}
              />
            </div>
            <SignaturePad value={signatureData} onChange={setSignatureData} />
            <p className="text-[11px] leading-snug text-muted-foreground">{t("accSignAgainHint")}</p>
            <Button
              type="button"
              loading={sign.pending}
              disabled={!signatureData || Boolean(signaturesDisabledReason)}
              onClick={() =>
                sign.run(async () => {
                  await signAccident(accident.id, signRole, signatureData ?? "", signerName);
                  // Поле чистим только после удачи: иначе отказ стёр бы
                  // подпись, которую человек уже поставил пальцем.
                  setSignatureData(null);
                  setSignerName("");
                })
              }
            >
              {t("accSignSave")}
            </Button>
            {signaturesDisabledReason && (
              <p className="text-[11px] leading-snug text-muted-foreground">
                {tError(signaturesDisabledReason)}
              </p>
            )}
            <BlockFooter saved={sign.saved} error={sign.error} />
          </div>
        )}
      </StepCard>

      {reportBlock}
    </div>
  );
}
