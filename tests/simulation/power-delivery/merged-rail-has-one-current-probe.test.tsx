import { test } from "bun:test"
import assert from "node:assert/strict"
import type { IbisConversionMetadata } from "@tscircuit/ibis-to-spice"
import { packageRails } from "../../../src/buffers"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
  DRIVER_CHIP,
} from "../../fixtures/power-delivery"

/** Three power balls stand behind one representative terminal of the coupled package. */
const POWER_BALL_COUNT = 3

test("merged rail aliases share the converter ball count and one board current probe", async () => {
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
    bindings: readonly { role: string }[]
  }
  assert.equal(bindings.filter(({ role }) => role === "power").length, 1)
  const [driver, receiver] = evidence.assembly as {
    metadata: IbisConversionMetadata
  }[]
  const [power, alias] = packageRails(driver.metadata).railPins.filter(
    ({ roles }) => roles.includes("powerClamp") || roles.includes("pullup"),
  )
  assert.ok(power && alias)
  assert.notEqual(power.physicalPin, alias.physicalPin)
  assert.equal(power.boardNode, alias.boardNode)
  assert.equal(power.dieNode, alias.dieNode)
  assert.equal(power.ballCount, POWER_BALL_COUNT)
  assert.equal(alias.ballCount, POWER_BALL_COUNT)
  assert.ok(power.packageElements.some((name) => name.startsWith("LPKGB")))
  assert.ok(
    packageRails(receiver.metadata).railPins.every(
      ({ ballCount }) => ballCount === 1,
    ),
  )
}, 60_000)
