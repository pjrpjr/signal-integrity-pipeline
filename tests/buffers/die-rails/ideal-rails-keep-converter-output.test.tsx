import { test } from "bun:test"
import assert from "node:assert/strict"
import { convertIbisModelToSpice } from "@tscircuit/ibis-to-spice"
import { createNativeSolver } from "../../../src/adapters"
import { withPackageDieRails } from "../../../src/buffers/die-rails"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import { modelRunDefinition } from "../../../src/simulation"
import { renderSsnByteLane } from "../../fixtures/ssn-byte-lane"

test("omitted and zero-valued packages add no die rail capacitance or warnings", async () => {
  const input = await renderSsnByteLane()
  const pipeline = new RoutedPipelineSolver({
    input,
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  pipeline.solveUntilStage("ChannelNetworkAssemblySolver")
  const [netlist] = pipeline.stageOutput("ChannelNetlistSolver").value
  const { plan } = netlist
  const { definition, run } = modelRunDefinition({
    model: plan.models[0],
    plan: { ...plan, states: [...plan.states], stimuli: [...plan.stimuli] },
  })
  const bytes = new TextEncoder().encode(
    String(Object.values(input.ibisSources)[0]),
  )
  const omitted = convertIbisModelToSpice(
    bytes,
    { ...definition, packagePolicy: "omit" },
    run,
  )
  const idealBytes = new TextEncoder().encode(
    new TextDecoder()
      .decode(bytes)
      .replace("R_pkg 0.05 0.05 0.05", "R_pkg 0 0 0")
      .replace("L_pkg 0.5n 0.5n 0.5n", "L_pkg 0 0 0"),
  )
  const ideal = convertIbisModelToSpice(idealBytes, definition, run)
  for (const result of [omitted, ideal]) {
    const { source, warnings } = withPackageDieRails(result)
    assert.equal(source, result.source)
    assert.deepEqual(
      warnings,
      result.warnings.filter(
        (warning) => !warning.includes("Die voltage sources bias"),
      ),
    )
  }
})
