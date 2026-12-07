import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import {
  ChannelTransientAnalysisSolver,
  routeWaveformDrawing,
} from "../../../src/simulation"
import {
  BOARD_POWER_DELIVERY,
  byteLaneDeck,
} from "../../fixtures/power-delivery"

test("the transient drawing shows signal probes and omits die voltages and rail current", async () => {
  const compiled = await byteLaneDeck({ powerDelivery: BOARD_POWER_DELIVERY })
  const solver = new ChannelTransientAnalysisSolver({
    compiled,
    artifactPrefix: "pdn-visualize",
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  await solver.stepAsync()
  const { value } = solver.getOutput()
  assert.ok(value.probes.some(({ quantity }) => quantity === "rail_current"))
  assert.ok(value.probes.some(({ quantity }) => quantity === "rail_voltage"))
  const signalProbes = compiled.probes.filter(
    ({ quantity }) => quantity === undefined,
  )
  const routes = compiled.evidence.routes as readonly { from: string }[]
  const signals = value.probes.filter(({ quantity }) => quantity === undefined)
  assert.ok(signals.length > 0)
  assert.deepEqual(
    solver.visualize(),
    routeWaveformDrawing({
      durationSeconds: compiled.durationSeconds,
      probes: signalProbes.map(({ name, signalSourceId }) => ({
        name,
        sourcePortId: signalSourceId,
        near: routes.some(({ from }) => from === signalSourceId),
      })),
      capture: { ...value, probes: signals },
      running: false,
    }),
  )
}, 60_000)
