import { t, type Locale } from "@/lib/i18n/messages";
import type {
  WarenschadenDriverSource,
  WarenschadenFault,
  WarenschadenFileKind,
  WarenschadenKind,
  WarenschadenStatus,
} from "@/types/database";

// Ключи строятся из значения enum — их полноту сторожит тест словаря, не keys-exist.
export const statusLabel = (x: WarenschadenStatus, l: Locale) => t(l, `uhbStatus_${x}`);
export const kindLabel = (x: WarenschadenKind, l: Locale) => t(l, `uhbKind_${x}`);
export const faultLabel = (x: WarenschadenFault, l: Locale) => t(l, `uhbFault_${x}`);
export const fileKindLabel = (x: WarenschadenFileKind, l: Locale) => t(l, `uhbFile_${x}`);
export const driverSourceLabel = (x: WarenschadenDriverSource, l: Locale) => t(l, `uhbDrvsrc_${x}`);
