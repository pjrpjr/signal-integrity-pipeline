import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
} from "../../fixtures/power-delivery"

test("the merged package terminal without a die branch gets no vias or current probe", async () => {
  const { deck, probes, evidence } = await byteLaneDeck({
    coupledRails: true,
    sharedClamp: true,
    powerDelivery: BOARD_POWER_DELIVERY,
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
}, 60_000)
