import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import {
  DIE_RAIL_CAPACITANCE_FARADS,
  dieRailPairs,
  packageRails,
} from "../../../src/buffers"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import { renderSsnByteLane } from "../../fixtures/ssn-byte-lane"

test("die rails and their capacitor do not depend on the pads' C_comp", async () => {
  const input = await renderSsnByteLane()
  const ibisSources = Object.fromEntries(
    Object.entries(input.ibisSources).map(([file, text]) => [
      file,
      String(text).replaceAll("C_comp 1p 1p 1p", "C_comp 0 0 0"),
    ]),
  )
  const pipeline = new RoutedPipelineSolver({
    input: { ...input, ibisSources },
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  pipeline.solveUntilStage("ChannelNetworkAssemblySolver")
  const [netlist] = pipeline.stageOutput("ChannelNetlistSolver").value
  assert.equal(netlist.models.length, 2)
  for (const model of netlist.models) {
    assert.ok(!model.source.includes("Ccomp PAD PD_REF 1e-12"))
    const [pair, ...others] = dieRailPairs(packageRails(model.metadata))
    assert.deepEqual(others, [])
    assert.ok(!model.source.includes("VDIE"))
    const capacitors = model.source
      .split("\n")
      .filter((line) => line.startsWith("CDIE"))
    assert.deepEqual(capacitors, [
      `CDIE0 ${pair.power} ${pair.ground} ${DIE_RAIL_CAPACITANCE_FARADS}`,
    ])
  }
}, 60_000)
