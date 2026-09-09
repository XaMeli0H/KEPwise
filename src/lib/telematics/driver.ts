// Фабрика драйверов телематики — единственное место, знающее о конкретных
// провайдерах. Остальной код работает через TelematicsDriver.

import { createGeotabDriver } from "./geotab";
import { createKepgeoDriver } from "./kepgeo";
import { createRevealDriver } from "./reveal";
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
  switch (provider) {
    case "reveal":
      return createRevealDriver(config, creds);
    case "geotab":
      return createGeotabDriver(config, creds);
    case "kepgeo":
      return createKepgeoDriver(config, creds);
    default:
      return createStubDriver();
  }
}
