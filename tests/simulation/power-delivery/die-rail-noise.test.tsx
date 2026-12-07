import "graphics-debug/matcher"
import { expect, test } from "bun:test"
import assert from "node:assert/strict"
import { createNativeSolver } from "../../../src/adapters"
import { routeDisplayItems } from "../../../src/board"
import { RoutedPipelineSolver } from "../../../src/pipeline"
import { routeWaveformDrawing } from "../../../src/simulation"
import {
  BOARD_POWER_DELIVERY,
  byteLaneCapture,
  DRIVER_CHIP,
  driverRailNoise,
} from "../../fixtures/power-delivery"
import { renderSsnByteLane, SSN_LANE_COUNT } from "../../fixtures/ssn-byte-lane"

/** Nominal power voltage of the synthetic driver model, relative to simulation ground. */
const POWER_VOLTS = 1.5
/** One bit at 800 Mbps takes 1.25 ns. */
const UNIT_INTERVAL_SECONDS = 1.25e-9
/** Check the output logic level late in each bit, after the edge settles. */
const BIT_SAMPLE_FRACTION = 0.8
/** Limit the SVG to roughly one displayed point per 50 ps of the capture. */
const DISPLAY_SAMPLE_COUNT = 101
/** Caption font size as a share of the plot width, so it fits on one line. */
const CAPTION_WIDTH_RATIO = 43
const PATTERN = "0101"
/**
 * The driver behind vias of negligible impedance landing on the ideal supply
 * (no supply network listed): its die rails then see the package alone.
 */
const PACKAGE_ONLY = {
  supplies: {},
  chips: {
    TX: {
      ...DRIVER_CHIP,
      via: { count: 1, resistanceOhm: 1e-9, inductanceH: 1e-15 },
      powerSpreadingInductanceH: 0,
    },
  },
}

test("droops die power and bounces die ground through the board power-delivery network", async () => {
  const board = await renderSsnByteLane({
    switchingLaneCount: SSN_LANE_COUNT,
    pattern: PATTERN,
  })
  const pipeline = new RoutedPipelineSolver({
    input: { ...board, powerDelivery: BOARD_POWER_DELIVERY },
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  await pipeline.solveAsync()
  const [copper] = pipeline.stageOutput("CopperGeometryExtractionSolver").value
  const [compiled] = pipeline.stageOutput("ChannelNetworkAssemblySolver").value
  const [capture] = pipeline.stageOutput("ChannelTransientAnalysisSolver").value
  const drivers = capture.probes.filter(
    ({ name }) => name.startsWith("DQ") && name.endsWith("_1"),
  )
  const power = capture.probes.find(({ name }) => name === "PDN_DIE_POWER_0_0")
  const ground = capture.probes.find(
    ({ name }) => name === "PDN_DIE_GROUND_0_0",
  )
  const current = capture.probes.find(
    ({ name }) => name === "PDN_POWER_CURRENT_0_0",
  )
  assert.ok(power && ground && current)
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
  // The board network's vias and plane add impedance in series with the
  // package, so the same switching moves the die rails further than the
  // package alone does.
  const boardNoise = driverRailNoise(capture)
  const packageNoise = driverRailNoise(
    await byteLaneCapture({
      pattern: PATTERN,
      powerDelivery: PACKAGE_ONLY,
    }),
  )
  assert.ok(boardNoise.droopVolts > packageNoise.droopVolts)
  assert.ok(boardNoise.bounceVolts > packageNoise.bounceVolts)
  // The supply delivers charge into the chip while its die power droops.
  const deepest = power.voltageLevels.indexOf(Math.min(...power.voltageLevels))
  assert.ok(current.voltageLevels[deepest] > 0)

  const displayIndices = routeDisplayItems({
    items: capture.timestampsSeconds.map((_, index) => index),
    limit: DISPLAY_SAMPLE_COUNT,
  })
  const traces = [...drivers, power, ground]
  const drawing = routeWaveformDrawing({
    board: copper,
    probes: traces.map(({ name, sourcePortId }) => ({
      name,
      sourcePortId,
      near: name.endsWith("_1"),
    })),
    capture: {
      ...capture,
      timestampsSeconds: displayIndices.map(
        (index) => capture.timestampsSeconds[index],
      ),
      probes: traces.map((trace) => ({
        ...trace,
        voltageLevels: displayIndices.map(
          (index) => trace.voltageLevels[index],
        ),
      })),
    },
    durationSeconds: compiled.durationSeconds,
    running: false,
  })
  const camera = drawing.rects?.find(({ label }) => label === "camera")
  assert.ok(camera)
  assert.ok(drawing.texts)
  const caption = {
    x: camera.center.x,
    y: camera.center.y + camera.height / 2,
    text: "Eight switching outputs (dashed) · Die power and ground (solid)",
    fontSize: camera.width / CAPTION_WIDTH_RATIO,
    anchorSide: "bottom_center" as const,
  }
  const captioned = { ...drawing, texts: [...drawing.texts, caption] }
  await expect(captioned).toMatchGraphicsSvg(import.meta.path, {
    backgroundColor: "#ffffff",
  })
}, 60_000)
