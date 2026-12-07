import { test } from "bun:test"
import assert from "node:assert/strict"
import type { IbisConversionMetadata } from "@tscircuit/ibis-to-spice"
import { packageRails } from "../../../src/buffers"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

/** Each of the two physical power pins represents three balls. */
const POWER_BALL_COUNT = 3

test("physical pins between the same rails share a converter port and current probe", async () => {
  const { deck, probes, evidence } = await byteLaneDeck({
    coupledRails: true,
    sharedClamp: true,
    powerDelivery: {
      ...BOARD_POWER_DELIVERY,
      chips: {
        TX: { ...DRIVER_CHIP, balls: { power: POWER_BALL_COUNT, ground: 1 } },
      },
    },
  })
  assert.deepEqual(
    probes
      .filter(({ quantity }) => quantity === "rail_current")
      .map(({ name }) => name),
    ["PDN_POWER_CURRENT_0_0"],
  )
  assert.ok(!deck.includes("PDNBALL0P1"))
  const { bindings } = evidence.powerDelivery as {
    bindings: readonly { role: string; ballCount: number }[]
  }
  const powerBindings = bindings.filter(({ role }) => role === "power")
  assert.equal(powerBindings.length, 1)
  const [driver, receiver] = evidence.assembly as {
    metadata: IbisConversionMetadata
  }[]
  const driverPower = packageRails(driver.metadata).railPins.find(({ roles }) =>
    roles.includes("pullup"),
  )
  assert.ok(driverPower)
  assert.ok(driverPower.roles.includes("powerClamp"))
  const driverBranches = driverPower.physicalBranches
  assert.ok(driverBranches)
  assert.equal(driverBranches.length, 2)
  const physicalPins = new Set(
    driverBranches.map(({ physicalPin }) => physicalPin),
  )
  assert.equal(physicalPins.size, driverBranches.length)
  for (const branch of driverBranches) {
    assert.equal(branch.boardNode, driverPower.subcircuitPort)
    assert.equal(branch.ballCount, POWER_BALL_COUNT)
  }
  assert.equal(
    powerBindings[0].ballCount,
    driverBranches.length * POWER_BALL_COUNT,
  )
  assert.ok(
    driverBranches.some(({ packageElements }) =>
      packageElements.some((name) => name.startsWith("LPKG")),
    ),
  )
  const receiverPower = packageRails(receiver.metadata).railPins.find(
    ({ roles }) => roles.includes("pullup"),
  )
  assert.ok(receiverPower)
  assert.ok(receiverPower.roles.includes("powerClamp"))
  assert.deepEqual(
    receiverPower.physicalBranches?.map(({ ballCount }) => ballCount),
    [1, 1],
  )
}, 60_000)
