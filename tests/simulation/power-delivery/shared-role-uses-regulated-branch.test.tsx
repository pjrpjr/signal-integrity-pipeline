import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  DRIVER_CHIP,
  KNOWN_LOAD_REGULATOR_OHM,
  knownLoad,
  PACKAGE_RESISTANCE_OHM,
} from "../../fixtures/power-delivery"

test("one loaded pullup and clamp port draws its reported current through the regulator", async () => {
  const loaded = await knownLoad({ chip: DRIVER_CHIP, pullupClamps: true })
  const expectedDrop =
    loaded.currentAmps *
    (KNOWN_LOAD_REGULATOR_OHM +
      DRIVER_CHIP.via.resistanceOhm +
      PACKAGE_RESISTANCE_OHM)
  assert.ok(loaded.currentAmps > 0.1)
  assert.ok(Math.abs(loaded.currentAmps - loaded.loadAmps) < 1e-4)
  assert.ok(Math.abs(loaded.dropVolts - expectedDrop) < 1e-4)
}, 60_000)
