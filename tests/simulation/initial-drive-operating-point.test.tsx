import { test } from "bun:test"
import assert from "node:assert/strict"
import {
  RoutedPipelineSolver,
  type RoutedStageSolver,
} from "../../src/pipeline"
import {
  ChannelNetworkAssemblySolver,
  type RoutedDeck,
  type RouteNetworkInput,
} from "../../src/simulation"
import { renderTwoTracePlanInput } from "../fixtures/two-trace-plan-input"
import { vendorAvailable } from "../fixtures/vendor-models"
import { ngspiceAvailable } from "../support/golden-checks"

/** The two-trace board's IBIS rail; every DC node voltage lies within it. */
const SUPPLY_V = 3.3

/** Margin for the vendor clamps' forward drop beyond either rail. */
const RAIL_MARGIN_V = 0.5

/** Render the two-trace board and return its first routed deck. */
async function routedDeck(pattern: string): Promise<string> {
  const input = await renderTwoTracePlanInput({
    props: { "data-pattern": pattern },
  })
  const context = {
    progress: (): void => undefined,
    runSolver: async (): Promise<never> => {
      throw new Error("deck test must not run the transient")
    },
  }
  const root = new RoutedPipelineSolver({ input, context })
  root.solveUntilStage("ChannelTransientAnalysisSolver")
  const network = root.getSolver<
    RoutedStageSolver<RouteNetworkInput, RoutedDeck>
  >(ChannelNetworkAssemblySolver.name)!
  return network.getOutput().value[0].deck
}

/** Replace the transient with a plain-Newton operating point. */
function operatingPointDeck(deck: string): string {
  // Without gmin and source stepping, ngspice keeps only its initial guess and Newton.
  // A large board deck exhausts those rescues as well; this small board shows the
  // same divergence once they are off.
  return deck
    .split("\n")
    .map((line) => {
      if (line.startsWith(".tran ")) return ".op"
      if (line.startsWith(".options "))
        return line.replace(".options ", ".options gminsteps=0 srcsteps=0 ")
      return line
    })
    .join("\n")
}

/** Node voltages printed by batch ngspice for an operating point. */
function nodeVoltages(output: string): Map<string, number> {
  const voltages = new Map<string, number>()
  for (const line of output.split("\n")) {
    const [node, value, extra] = line
      .replaceAll("\t", " ")
      .split(" ")
      .filter((word) => word !== "")
    if (extra !== undefined || value === undefined) continue
    const voltage = Number(value)
    if (Number.isFinite(voltage)) voltages.set(node, voltage)
  }
  return voltages
}

for (const pattern of ["10", "01"]) {
  test.failing.skipIf(
    !vendorAvailable("sn74lvc1g04.ibs") || !ngspiceAvailable(),
  )(
    `driver starting at ${pattern[0]} has an operating point`,
    async () => {
      const deck = operatingPointDeck(await routedDeck(pattern))
      const run = Bun.spawnSync(["ngspice", "-n", "-b"], {
        stdin: Buffer.from(deck),
      })
      const voltages = nodeVoltages(run.stdout.toString())
      const drivers = deck
        .split("\n")
        .filter((line) => line.startsWith("XIBIS"))
        .map((line) => line.split(" ")[1])
      assert.ok(drivers.length > 0)
      for (const node of drivers) {
        const voltage = voltages.get(node)
        assert.ok(voltage !== undefined, `${node}: no operating point`)
        assert.ok(
          voltage > -RAIL_MARGIN_V && voltage < SUPPLY_V + RAIL_MARGIN_V,
          `${node}: ${voltage} V lies outside the rails`,
        )
      }
    },
    60000,
  )
}
