import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  DRIVER_CHIP,
  KNOWN_LOAD_REGULATOR_OHM,
  knownLoad,
  PACKAGE_RESISTANCE_OHM,
} from "../../fixtures/power-delivery"

/** Allowed relative error of the settled series resistance. */
const TOLERANCE = 0.02
const VIA_COUNTS = [1, 4]
/** A large via resistance, so the via count shows clearly against the package. */
const VIA_OHM = 0.1

test("parallel vias divide only the via resistance", async () => {
  for (const count of VIA_COUNTS) {
    const { currentAmps, dropVolts } = await knownLoad({
      chip: {
        ...DRIVER_CHIP,
        via: { ...DRIVER_CHIP.via, count, resistanceOhm: VIA_OHM },
      },
    })
    const measuredOhm = dropVolts / currentAmps
    const expectedOhm =
      KNOWN_LOAD_REGULATOR_OHM + VIA_OHM / count + PACKAGE_RESISTANCE_OHM
    assert.ok(
      Math.abs(measuredOhm - expectedOhm) <= TOLERANCE * expectedOhm,
      `${count} vias: ${measuredOhm} vs ${expectedOhm} ohm`,
    )
  }
}, 120_000)
