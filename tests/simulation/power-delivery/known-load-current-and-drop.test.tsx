import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  DRIVER_CHIP,
  KNOWN_LOAD_REGULATOR_OHM,
  knownLoad,
  PACKAGE_RESISTANCE_OHM,
} from "../../fixtures/power-delivery"

/** Allowed relative error of the settled DC values. */
const TOLERANCE = 0.02
/** Die ground carries no load current here; allow a microvolt. */
const GROUND_TOLERANCE_VOLTS = 1e-6

test("a known load draws signed current and drops die power by I times the series resistance", async () => {
  const { currentAmps, loadAmps, dropVolts, groundVolts } = await knownLoad({
    chip: DRIVER_CHIP,
  })
  // Current flows from the plane into the chip and out through the terminations.
  assert.ok(currentAmps > 0, `${currentAmps}`)
  assert.ok(Math.abs(currentAmps - loadAmps) <= TOLERANCE * loadAmps)
  const seriesOhm =
    KNOWN_LOAD_REGULATOR_OHM +
    DRIVER_CHIP.via.resistanceOhm +
    PACKAGE_RESISTANCE_OHM
  const expectedDropVolts = currentAmps * seriesOhm
  assert.ok(dropVolts > 0, `${dropVolts}`)
  assert.ok(
    Math.abs(dropVolts - expectedDropVolts) <= TOLERANCE * expectedDropVolts,
    `${dropVolts} vs ${expectedDropVolts}`,
  )
  assert.ok(Math.abs(groundVolts) <= GROUND_TOLERANCE_VOLTS, `${groundVolts}`)
}, 60_000)
