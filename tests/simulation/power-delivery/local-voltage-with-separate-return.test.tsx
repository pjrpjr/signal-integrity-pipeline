import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { ChannelTransientAnalysisSolver } from "../../../src/simulation"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
  probeLevels,
} from "../../fixtures/power-delivery"

test("decoupling returns to VSSQ and rail voltage is signed relative to the local die return", async () => {
  const compiled = await byteLaneDeck({
    separateReturn: true,
    powerDelivery: BOARD_POWER_DELIVERY,
  })
  const { powerDelivery } = compiled.evidence
  const { supplies, bindings } = powerDelivery as {
    supplies: readonly { returnNode: string; supplyNode: string }[]
    bindings: readonly { role: string; boardNode: string }[]
  }
  const [{ returnNode, supplyNode }] = supplies
  assert.notEqual(returnNode, "0")
  assert.ok(
    bindings.some(
      ({ role, boardNode }) => role === "ground" && boardNode === returnNode,
    ),
  )
  assert.ok(compiled.deck.includes(` ${supplyNode} ${returnNode} 1.5`))
  assert.ok(compiled.deck.includes(`CPDNPLANE0C PDNPLANE0C ${returnNode} `))
  assert.ok(
    compiled.deck.includes(`CPDNPLANE0CAP0 PDNPLANE0CAP0L ${returnNode} `),
  )
  const local = compiled.probes.find(
    ({ name }) => name === "PDN_DIE_SUPPLY_0_1",
  )
  const ground = compiled.probes.find(
    ({ name }) => name === "PDN_DIE_GROUND_0_1",
  )
  assert.ok(local && ground)
  assert.equal(local.referenceNode, ground.signalNode)
  assert.equal(ground.referenceNode, returnNode)

  const solver = new ChannelTransientAnalysisSolver({
    compiled,
    artifactPrefix: "pdn-return",
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  await solver.stepAsync()
  const { value: capture } = solver.getOutput()
  const differential = probeLevels({ capture, name: local.name })
  const returnVolts = probeLevels({ capture, name: ground.name })
  const powerVolts = probeLevels({ capture, name: "PDN_DIE_POWER_0_1" })
  const current = probeLevels({ capture, name: "PDN_POWER_CURRENT_0_0" })
  const dip = differential.indexOf(Math.min(...differential))
  assert.ok(differential[dip] < 1.45 && differential[dip] > 0)
  assert.ok(current[dip] > 0)
  assert.ok(
    Math.abs(differential[dip] - (powerVolts[dip] - returnVolts[dip])) < 1e-10,
  )
}, 60_000)
