import { test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { sha256 } from "../../../src/kernel"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import {
  type ChannelNetlist,
  ChannelTransientAnalysisSolver,
  type RoutedDeck,
  type VoltageProbePlan,
} from "../../../src/simulation"
import { routedRequest } from "../../../src/simulation/channel-transient-analysis"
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
  const buffer = driver.source
    .split("\n")
    .find((line) => line.startsWith("XBUF0 "))
  assert.ok(buffer, "expected the first buffer in the driver instance")
  // XBUF0 connects to the die pad, pullup, pulldown and then the other terminals.
  const [, , pullup, pulldown] = buffer.split(" ")
  assert.ok(pullup && pulldown)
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

test("reproduces ideal die rails during simultaneous switching on eight outputs", async () => {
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
  // Reproduction of the README limitation "Die POWER/GND references always
  // connect directly to perfect rails": eight outputs switch together, yet
  // the die supply and ground never move. A fix that models simultaneous
  // switching noise flips these two assertions and redraws the snapshot.
  assert.deepEqual([...new Set(power.voltageLevels)], [POWER_VOLTS])
  assert.deepEqual([...new Set(ground.voltageLevels)], [GROUND_VOLTS])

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
