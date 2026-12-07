import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  measureDieRailNoise,
} from "../../fixtures/power-delivery"
import { SSN_LANE_COUNT } from "../../fixtures/ssn-byte-lane"

/** The "extra" board carries four times the default decoupling capacitors. */
const EXTRA_DECOUPLING_FACTOR = 4

test("droops die power most with no decoupling and least with extra decoupling", async () => {
  const droops: number[] = []
  const decouplingCapacitors = BOARD_POWER_DELIVERY.decouplingCapacitors
  const boards = [
    [],
    decouplingCapacitors,
    decouplingCapacitors.map((group) => ({
      ...group,
      count: group.count * EXTRA_DECOUPLING_FACTOR,
    })),
  ]
  for (const groups of boards) {
    const { droopVolts } = await measureDieRailNoise({
      switchingLaneCount: SSN_LANE_COUNT,
      powerDelivery: { ...BOARD_POWER_DELIVERY, decouplingCapacitors: groups },
    })
    droops.push(droopVolts)
  }
  const [none, standard, extra] = droops
  assert.ok(none > standard, `none ${none} V, default ${standard} V`)
  assert.ok(standard > extra, `default ${standard} V, extra ${extra} V`)
}, 60_000)
