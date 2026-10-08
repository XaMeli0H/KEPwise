// Выбор места вещи с «+ Новое место» прямо в списке (спек 6.1): у новой фирмы
// мест ещё нет, и заводить их отдельной страницей перед первой вещью — лишний
// круг. Новое место создаётся сразу (createPlace) и встаёт выбранным.
//
// Два режима. Дерево (`tree`, спек 2026-10-08 § 4): подписи полные — «Potsdam»,
// «Potsdam · Склад», «Гараж» (у фирмы с одной локацией без приставки); новое место —
// комната выбранной локации или общее место фирмы. Плоский список (`places`) — для
// экранов пересчёта, которые Task 7 переведёт на дерево.
"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { createPlace } from "@/lib/actions/inventory";
import {
  newPlaceOption,
  pickerOptions,
  type PickerLocation,
  type PickerOption,
} from "@/lib/inventory/place-options";
import type { PlaceNode } from "@/lib/inventory/place-tree";
import { Spinner } from "@/components/ui/spinner";

export type PlaceOption = { id: string; name: string };
export type PickerTree = { multiLocation: boolean; roots: PlaceNode[] };

const NEW = "__new__";
const SHARED = "__shared__";

type Common = {
  value: string;
  onChange: (placeId: string) => void;
  id?: string;
};
type TreeProps = Common & {
  tree: PickerTree;
  /** Без него «+ Новое место» не показывается. Места-локации, куда человек может завести комнату. */
  allowCreate?: { locations: PickerLocation[] };
  places?: never;
  onCreated?: (option: PickerOption) => void;
  canCreate?: never;
};
type FlatProps = Common & {
  /** Только неархивные места локации. */
  places: PlaceOption[];
  /** Новое место — родитель добавляет его в свой список. */
  onCreated: (place: PlaceOption) => void;
  canCreate?: boolean;
  tree?: never;
  allowCreate?: never;
};

export function PlacePicker(props: TreeProps | FlatProps) {
  const { value, onChange, id = "inv-place" } = props;
  const { t, tError } = useI18n();
  const tree = props.tree;
  const locations = props.allowCreate?.locations;

  // Заведённые прямо здесь места (дерево) — с полной подписью, как у соседей по списку.
  const [created, setCreated] = useState<PickerOption[]>([]);
  const options = useMemo<PickerOption[]>(() => {
    const base = tree ? pickerOptions(tree) : props.places.map((p) => ({ id: p.id, label: p.name }));
    return [...base, ...created.filter((c) => !base.some((b) => b.id === c.id))];
  }, [tree, props.places, created]);

  const canCreate = tree ? Boolean(props.allowCreate) : props.canCreate !== false;
  // Куда класть новое место: локация (комната) или «общее». Фирма с одной локацией — только комната.
  const targets = useMemo(() => {
    if (!tree) return [];
    const list: { key: string; label: string; location: PickerLocation | null }[] = (locations ?? []).map((l) => ({
      key: l.placeId,
      label: l.label,
      location: l,
    }));
    if (tree.multiLocation || list.length === 0) list.push({ key: SHARED, label: t("invPlaceRelocateShared"), location: null });
    return list;
  }, [tree, locations, t]);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const target = targets.find((x) => x.key === targetKey) ?? targets[0] ?? null;

  // Мест нет — сразу поле нового места: выбирать не из чего.
  const [adding, setAdding] = useState(options.length === 0 && canCreate);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useGuardedSubmit();
  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  const create = () => {
    const clean = name.trim();
    if (!clean) {
      setError(t("invErrPlaceNameInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        if (props.tree) {
          if (!target) return;
          const parent = target.location;
          const { id: placeId } = parent
            ? await createPlace({ kind: "room", parentPlaceId: parent.placeId, name: clean })
            : await createPlace({ kind: "shared", name: clean });
          const option = newPlaceOption({ id: placeId, name: clean, parent }, props.tree.multiLocation, locations ?? []);
          setCreated((prev) => [...prev, option]);
          props.onCreated?.(option);
          onChange(placeId);
        } else {
          const { id: placeId } = await createPlace({ kind: "room", name: clean });
          setCreated((prev) => [...prev, { id: placeId, label: clean }]);
          props.onCreated({ id: placeId, name: clean });
          onChange(placeId);
        }
        setName("");
        setAdding(false);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-2">
      {!adding && (
        <select
          id={id}
          value={value}
          onChange={(e) => {
            if (e.target.value === NEW) {
              setAdding(true);
              return;
            }
            onChange(e.target.value);
          }}
          className={field}
          required
        >
          <option value="">{t("invPickPlace")}</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {canCreate && <option value={NEW}>＋ {t("invNewPlace")}</option>}
        </select>
      )}
      {adding && (
        <div className="space-y-1">
          {options.length === 0 && <p className="text-xs text-muted-foreground">{t("invNoPlacesYet")}</p>}
          {targets.length > 1 && (
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("invPlaceNewWhere")}
              <select value={target?.key ?? ""} onChange={(e) => setTargetKey(e.target.value)} className={field}>
                {targets.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex gap-2">
            <input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                // Enter в поле места не отправляет всю форму вещи — только создаёт место.
                if (e.key === "Enter") {
                  e.preventDefault();
                  create();
                }
              }}
              maxLength={80}
              placeholder={t("invNewPlacePlaceholder")}
              className={field}
              autoFocus={options.length > 0}
            />
            <button
              type="button"
              onClick={create}
              disabled={pending}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {pending && <Spinner />}
              {t("invAddPlace")}
            </button>
          </div>
          {options.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
              className="text-xs text-muted-foreground underline"
            >
              {t("invPickExistingPlace")}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
