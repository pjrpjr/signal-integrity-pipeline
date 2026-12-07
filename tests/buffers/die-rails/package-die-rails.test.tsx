import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { dieRailPairs, packageRails } from "../../../src/buffers"
import { sha256 } from "../../../src/kernel"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import {
  type ChannelNetlist,
  ChannelTransientAnalysisSolver,
  type RoutedDeck,
  routedRequest,
  type VoltageProbePlan,
} from "../../../src/simulation"
import { renderSsnByteLane, SSN_LANE_COUNT } from "../../fixtures/ssn-byte-lane"
import { matchWaveformSnapshot } from "../../fixtures/waveform-snapshot"

/** Nominal voltages of the synthetic driver model, relative to simulation ground. */
const POWER_VOLTS = 1.5
const GROUND_VOLTS = 0
/** One bit at 800 Mbps takes 1.25 ns. */
const UNIT_INTERVAL_SECONDS = 1.25e-9
/** Check the output logic level late in each bit, after the edge settles. */
const BIT_SAMPLE_FRACTION = 0.8
const PATTERN = "0101"
/** Smallest die rail excursion that counts as simultaneous switching noise. */
const MIN_RAIL_NOISE_VOLTS = 0.1

/** Save the converter's actual pullup and pulldown nodes, inside the driver instance. */
function withDieRailProbes({
  compiled,
  netlist,
}: {
  compiled: RoutedDeck
  netlist: ChannelNetlist
}): RoutedDeck {
  const driverIndex = netlist.models.findIndex((model) =>
    model.metadata.pins.some((pin) => pin.runState.mode === "output"),
  )
  assert.ok(driverIndex >= 0, "expected a driving IBIS instance")
  const driver = netlist.models[driverIndex]
  const [pin] = driver.metadata.pins
  // All eight buffers share one die power and die ground pair.
  const [pair, ...others] = dieRailPairs(packageRails(driver.metadata))
  assert.ok(pair !== undefined && others.length === 0)
  const { power: pullup, ground: pulldown } = pair
  const rails = [
    { name: "Die power", terminal: pullup, port: pin.references.pullup },
    { name: "Die ground", terminal: pulldown, port: pin.references.pulldown },
  ]
  const railProbes = rails.map(
    ({ name, terminal, port }, index): VoltageProbePlan => ({
      name,
      simulationVoltageProbeId: `die_rail_${index}`,
      column: compiled.probes.length + index + 1,
      signalSourceId: port,
      signalNode: `xibis${driverIndex}.${terminal.toLowerCase()}`,
      referenceSourceId: netlist.groundSourcePortId,
      referenceNode: "0",
    }),
  )
  const saves = railProbes.map(({ signalNode }) => `v(${signalNode})`).join(" ")
  assert.ok(compiled.deck.includes("\n.save "))
  const deck = compiled.deck.replace("\n.save ", `\n.save ${saves} `)
  return {
    ...compiled,
    deck,
    probes: [...compiled.probes, ...railProbes],
    requestSha256: sha256(JSON.stringify(routedRequest({ deck }))),
  }
}

test("package die rails droop and bounce while eight outputs switch together", async () => {
  const context = {
    runSolver: createNativeSolver(),
    progress: () => undefined,
  }
  const pipeline = new RoutedPipelineSolver({
    input: await renderSsnByteLane({
      switchingLaneCount: SSN_LANE_COUNT,
      pattern: PATTERN,
    }),
    context,
  })
  pipeline.solveUntilStage("ChannelTransientAnalysisSolver")
  const [netlist] = pipeline.stageOutput("ChannelNetlistSolver").value
  const [compiled] = pipeline.stageOutput("ChannelNetworkAssemblySolver").value
  const [board] = pipeline.stageOutput("CopperGeometryExtractionSolver").value
  const transient = new ChannelTransientAnalysisSolver({
    compiled: withDieRailProbes({ compiled, netlist }),
    artifactPrefix: "ssn-byte-lane",
    context,
  })
  await transient.stepAsync()
  const { value: capture } = transient.getOutput()
  const drivers = capture.probes.filter(({ name }) => name.endsWith("_1"))
  const [power, ground] = capture.probes.slice(-2)
  assert.equal(drivers.length, SSN_LANE_COUNT)
  for (const [bit, level] of Array.from(PATTERN).entries()) {
    const sampleTimeSeconds =
      (bit + BIT_SAMPLE_FRACTION) * UNIT_INTERVAL_SECONDS
    const sample = capture.timestampsSeconds.findIndex(
      (time) => time >= sampleTimeSeconds,
    )
    assert.ok(sample >= 0)
    for (const { name, voltageLevels } of drivers) {
      assert.equal(
        Number(voltageLevels[sample] > POWER_VOLTS / 2),
        Number(level),
        name,
      )
    }
  }
  // The die rails reach the board rails through the package power and ground
  // balls, so eight outputs switching together pull the die supply down and
  // lift the die ground.
  const powerDroopVolts = POWER_VOLTS - Math.min(...power.voltageLevels)
  const groundBounceVolts = Math.max(...ground.voltageLevels) - GROUND_VOLTS
  assert.ok(powerDroopVolts > MIN_RAIL_NOISE_VOLTS, `${powerDroopVolts}`)
  assert.ok(groundBounceVolts > MIN_RAIL_NOISE_VOLTS, `${groundBounceVolts}`)

  const traces = [...drivers, power, ground]
  matchWaveformSnapshot({
    state: {
      board,
      probes: traces.map(({ name, sourcePortId }) => ({
        name,
        sourcePortId,
        near: name.endsWith("_1"),
      })),
      durationSeconds: compiled.durationSeconds,
      running: false,
    },
    capture: { ...capture, probes: traces },
    testPath: import.meta.path,
  })
}, 60_000)
