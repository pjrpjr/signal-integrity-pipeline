import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { type RoutedCapture, routeWaveformDrawing } from "../../src/simulation"

/** Draw one point per 50 ps of the 5 ns switching capture. */
const INTERVALS = 100
/** Round plotted samples to 10 mV; the test's electrical assertions use raw data. */
const VOLTAGE_STEP = 0.01
/** Allow solver-version rounding of the visible waveform by at most two pixels. */
const POINT_TOLERANCE_PIXELS = 2
/** Caption size as a share of the plot width. */
const CAPTION_WIDTH_RATIO = 43

/** Interpolate the adaptive solver samples on a fixed time grid. */
function displayCapture(capture: RoutedCapture): RoutedCapture {
  const times = capture.timestampsSeconds
  const timestampsSeconds = Array.from(
    { length: INTERVALS + 1 },
    (_, index) => (index / INTERVALS) * times.at(-1)!,
  )
  const brackets = timestampsSeconds.map((time) => {
    const upper = Math.max(
      1,
      times.findIndex((sample) => sample >= time),
    )
    const lower = upper - 1
    const fraction = (time - times[lower]) / (times[upper] - times[lower])
    return { lower, upper, fraction }
  })
  return {
    ...capture,
    timestampsSeconds,
    probes: capture.probes.map((probe) => ({
      ...probe,
      voltageLevels: brackets.map(({ lower, upper, fraction }) => {
        const { voltageLevels } = probe
        const value =
          voltageLevels[lower] +
          fraction * (voltageLevels[upper] - voltageLevels[lower])
        return Math.round(value / VOLTAGE_STEP) * VOLTAGE_STEP
      }),
    })),
  }
}

/** SVG markup and the exported pixel coordinates of each polyline or polygon. */
interface WaveformSvg {
  markup: string
  coordinates: number[][]
}

/** Keep labels and styles exact and compare visible points without rasterizing text. */
function waveformSvg(svg: string): WaveformSvg {
  const text = svg.split(' data-points="')
  const points =
    text[0] +
    text
      .slice(1)
      .map((part) => part.slice(part.indexOf('"') + 1))
      .join("")
  const [head, ...paths] = points.split(' points="')
  return {
    markup:
      head + paths.map((part) => part.slice(part.indexOf('"') + 1)).join(""),
    coordinates: paths.map((part) =>
      part
        .slice(0, part.indexOf('"'))
        .replaceAll(",", " ")
        .split(" ")
        .map(Number),
    ),
  }
}

/** Compare the SVG text so platform fonts cannot affect the snapshot. */
export function matchWaveformSnapshot({
  state,
  capture,
  testPath,
}: {
  state: Omit<Parameters<typeof routeWaveformDrawing>[0], "capture">
  capture: RoutedCapture
  testPath: string
}): void {
  const drawing = routeWaveformDrawing({
    ...state,
    capture: displayCapture(capture),
  })
  const camera = drawing.rects?.find(({ label }) => label === "camera")
  assert.ok(camera && drawing.texts)
  const caption = {
    x: camera.center.x,
    y: camera.center.y + camera.height / 2,
    text: "Eight switching outputs (dashed) · Die power and ground (solid)",
    fontSize: camera.width / CAPTION_WIDTH_RATIO,
    anchorSide: "bottom_center" as const,
  }
  const svg = getSvgFromGraphicsObject(
    { ...drawing, texts: [...drawing.texts, caption] },
    { backgroundColor: "#ffffff" },
  )
  const name = basename(testPath).split(".test.")[0]
  const path = join(dirname(testPath), "__snapshots__", `${name}.snap.svg`)
  if (!existsSync(path) || process.env.BUN_UPDATE_SNAPSHOTS) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, svg)
    return
  }
  const expected = waveformSvg(readFileSync(path, "utf8"))
  const actual = waveformSvg(svg)
  assert.ok(
    actual.markup === expected.markup,
    `Waveform snapshot ${path} layout differs`,
  )
  assert.equal(actual.coordinates.length, expected.coordinates.length)
  for (const [index, coordinates] of actual.coordinates.entries()) {
    const reference = expected.coordinates[index]
    assert.equal(coordinates.length, reference.length, `Waveform path ${index}`)
    for (const [i, value] of coordinates.entries()) {
      const distance = Math.abs(value - reference[i])
      assert.ok(
        distance <= POINT_TOLERANCE_PIXELS,
        `Waveform path ${index}, coordinate ${i}: ${distance}px`,
      )
    }
  }
}
