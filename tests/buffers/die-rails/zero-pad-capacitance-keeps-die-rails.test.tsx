import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import {
  componentSubcircuit,
  DIE_RAIL_CAPACITANCE_FARADS,
  dieRailPairs,
  parseSpiceNetlist,
  sameSpiceName,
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
    const parsed = parseSpiceNetlist(model.source)
    const [pair, ...others] = dieRailPairs(parsed)
    assert.deepEqual(others, [])
    const elements = componentSubcircuit(parsed).elements
    // Only the package branch reaches each die rail: no source ties it to ground.
    const grounded = elements.filter(
      ({ letter, nodes }) => letter === "V" && sameSpiceName(nodes[1], "0"),
    )
    assert.deepEqual(grounded, [])
    const capacitors = elements.filter(
      ({ letter, nodes }) =>
        letter === "C" &&
        sameSpiceName(nodes[0], pair.pullup) &&
        sameSpiceName(nodes[1], pair.pulldown),
    )
    assert.deepEqual(
      capacitors.map(({ value }) => value),
      [DIE_RAIL_CAPACITANCE_FARADS],
    )
  }
}, 60_000)
