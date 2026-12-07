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
const BALL_COUNTS = [1, 4]
/** Vias this small leave the package as the only part that changes with the ball count. */
const VIA_OHM = 1e-6

test("parallel power balls divide only the package rail resistance", async () => {
  for (const power of BALL_COUNTS) {
    const { currentAmps, dropVolts } = await knownLoad({
      chip: {
        ...DRIVER_CHIP,
        balls: { power, ground: 1 },
        via: { ...DRIVER_CHIP.via, resistanceOhm: VIA_OHM },
      },
    })
    const measuredOhm = dropVolts / currentAmps
    const expectedOhm =
      KNOWN_LOAD_REGULATOR_OHM +
      VIA_OHM / power +
      PACKAGE_RESISTANCE_OHM / power
    assert.ok(
      Math.abs(measuredOhm - expectedOhm) <= TOLERANCE * expectedOhm,
      `${power} balls: ${measuredOhm} vs ${expectedOhm} ohm`,
    )
  }
}, 120_000)
