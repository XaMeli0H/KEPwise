// Фабрика драйверов телематики — единственное место, знающее о конкретных
// провайдерах. Остальной код работает через TelematicsDriver. С 01.10 живой
// провайдер один — KEPgeo; stub остаётся для юнит-тестов.

import { createKepgeoDriver } from "./kepgeo";
import { createStubDriver } from "./stub";
import type {
  TelematicsConfig,
  TelematicsCredentials,
  TelematicsDriver,
  TelematicsProviderId,
} from "./types";

export function createDriver(
  provider: TelematicsProviderId,
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  return provider === "kepgeo" ? createKepgeoDriver(config, creds) : createStubDriver();
}
