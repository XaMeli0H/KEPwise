import { calcHealthStatus, calcKmUntilService } from "../src/lib/fleet/health";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

// 13500 km until service
assert(calcKmUntilService(100000, 90000, 15000) === 5000, "green km");
assert(calcHealthStatus(100000, 90000, 15000) === "green", "green status");

// 1500 km until service
assert(calcKmUntilService(100000, 86500, 15000) === 1500, "yellow km");
assert(calcHealthStatus(100000, 86500, 15000) === "yellow", "yellow status");

// 500 km until service (red boundary)
assert(calcKmUntilService(100000, 85500, 15000) === 500, "red km boundary");
assert(calcHealthStatus(100000, 85500, 15000) === "red", "red status");

// overdue
assert(calcKmUntilService(120000, 100000, 15000) === -5000, "overdue km");
assert(calcHealthStatus(120000, 100000, 15000) === "red", "overdue red");

console.log("Health smoke tests passed.");
