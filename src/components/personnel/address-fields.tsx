"use client";

// Адрес сотрудника тремя полями (215) — для формы «Добавить сотрудника» и для
// правки карточки. PLZ не из пяти цифр — подсказка под полем, а не запрет:
// у водителей бывают зарубежные адреса («300001 Timișoara»).

import { useEffect, useRef, useState } from "react";
import { Input, Label } from "@/components/ui/input";
import { isGermanPostalCode } from "@/lib/personnel/address";
import { useI18n } from "@/lib/i18n/context";

export function AddressFields({
  street = "",
  postalCode = "",
  city = "",
}: {
  street?: string;
  postalCode?: string;
  city?: string;
}) {
  const { t } = useI18n();
  const [plz, setPlz] = useState(postalCode);
  const boxRef = useRef<HTMLDivElement>(null);
  // Поле не управляемое: форма «Добавить сотрудника» после сохранения зовёт
  // reset(), и подсказка должна погаснуть вместе с полем.
  useEffect(() => {
    const form = boxRef.current?.closest("form");
    if (!form) return;
    const onReset = () => setPlz(postalCode);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [postalCode]);
  const foreign = plz.trim() !== "" && !isGermanPostalCode(plz.trim());
  return (
    <div ref={boxRef} className="space-y-3">
      <div>
        <Label htmlFor="address_street">{t("addressStreet")}</Label>
        <Input id="address_street" name="address_street" autoComplete="off" defaultValue={street} />
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <div>
          <Label htmlFor="address_postal_code">{t("postalCode")}</Label>
          <Input
            id="address_postal_code"
            name="address_postal_code"
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            defaultValue={postalCode}
            onChange={(ev) => setPlz(ev.target.value)}
            aria-describedby={foreign ? "address_postal_code_hint" : undefined}
          />
        </div>
        <div>
          <Label htmlFor="address_city">{t("addressCity")}</Label>
          <Input id="address_city" name="address_city" autoComplete="off" defaultValue={city} />
        </div>
      </div>
      {foreign && (
        <p id="address_postal_code_hint" className="text-[11px] text-muted-foreground">
          {t("postalCodeForeignHint")}
        </p>
      )}
    </div>
  );
}
