import { test } from "bun:test"
import assert from "node:assert/strict"
import type { PowerDeliveryNetwork } from "../../../src/simulation"
import { validatePowerDeliveryNetwork } from "../../../src/simulation/power-delivery-validation"
import {
  BOARD_POWER_DELIVERY,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

/** A count that is a whole number but would make a divisor infinite. */
const HUGE_COUNT = 1e200

test("invalid power-delivery values fail with the path of the field", () => {
  const cases: [network: unknown, field: string][] = [
    [
      {
        ...BOARD_POWER_DELIVERY,
        chips: {
          TX: {
            ...DRIVER_CHIP,
            via: { ...DRIVER_CHIP.via, count: HUGE_COUNT },
          },
        },
      },
      "powerDelivery.chips.TX.via.count must be a whole number of at least 1",
    ],
    [
      {
        ...BOARD_POWER_DELIVERY,
        chips: { TX: { ...DRIVER_CHIP, balls: { power: 1.5, ground: 1 } } },
      },
      "powerDelivery.chips.TX.balls.power must be a whole number of at least 1",
    ],
    [
      {
        ...BOARD_POWER_DELIVERY,
        chips: {
          TX: {
            ...DRIVER_CHIP,
            die: { capacitanceF: Number.NaN, resistanceOhm: 0.1 },
          },
        },
      },
      "powerDelivery.chips.TX.die.capacitanceF must be a finite positive number",
    ],
    [
      {
        ...BOARD_POWER_DELIVERY,
        chips: { TX: { ...DRIVER_CHIP, via: undefined } },
      },
      "powerDelivery.chips.TX.via must be a plain object",
    ],
    [
      {
        supplies: {
          VDD: {
            ...BOARD_POWER_DELIVERY.supplies.VDD,
            regulator: { resistanceOhm: -1, inductanceH: 1e-9 },
          },
        },
        chips: {},
      },
      "powerDelivery.supplies.VDD.regulator.resistanceOhm must be a finite positive number",
    ],
  ]
  for (const [network, field] of cases) {
    assert.throws(
      () => validatePowerDeliveryNetwork(network as PowerDeliveryNetwork),
      (error: Error & { code?: string }) =>
        error.code === "electrical_input" && error.message.includes(field),
      field,
    )
  }
  // Spreading inductances may be zero.
  validatePowerDeliveryNetwork({
    ...BOARD_POWER_DELIVERY,
    chips: {
      TX: {
        ...DRIVER_CHIP,
        powerSpreadingInductanceH: 0,
        groundSpreadingInductanceH: 0,
      },
    },
  })
})
