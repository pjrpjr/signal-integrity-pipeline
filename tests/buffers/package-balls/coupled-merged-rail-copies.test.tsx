import { test } from "bun:test"
import assert from "node:assert/strict"
import { convertIbisModelToSpice } from "@tscircuit/ibis-to-spice"
import { createNativeSolver } from "../../../src/adapters"
import {
  packageRailBranch,
  parseSpiceNetlist,
  withParallelRailBalls,
} from "../../../src/buffers"
import { withPackageDieRails } from "../../../src/buffers/die-rails"
import { source } from "../../fixtures/coupled-package"
import { packageInput, renderPackageModel } from "../../fixtures/package-input"

/** Copies of each rail branch: three power balls, two ground balls. */
const POWER_BALLS = 3
const GROUND_BALLS = 2

test("ball copies follow coupled, lossless and merged package rail branches", async () => {
  const base = packageInput(await renderPackageModel(true))
  const { pinMap } = base.definition
  const definition = {
    ...base.definition,
    references: {
      A1: { pullup: pinMap.V1, powerClamp: pinMap.V1 },
      B1: { pullup: pinMap.V2, powerClamp: pinMap.V2 },
    },
  }
  const merged = source.replace(
    "[Model] input",
    `V2 VDD2 POWER
[Pin Mapping] pulldown_ref pullup_ref gnd_clamp_ref power_clamp_ref
A1 GND PWR GND PWR
B1 GND PWR GND PWR
G1 GND NC GND NC
V1 NC NC NC PWR
V2 NC NC NC PWR
[Model] input`,
  )
  const resistance = source.slice(
    source.indexOf("[Resistance Matrix]"),
    source.indexOf("[Inductance Matrix]"),
  )
  const lossy = convertIbisModelToSpice(merged, definition, base.run).source
  const lossless = convertIbisModelToSpice(
    merged.replace(resistance, ""),
    definition,
    base.run,
  ).source
  // REF0 is V1 (power), REF1 is G1 (ground), REF2 is V2, merged into V1's branch.
  const balls = [
    { terminal: "REF0", count: POWER_BALLS },
    { terminal: "REF1", count: GROUND_BALLS },
    { terminal: "REF2", count: POWER_BALLS },
  ]

  // Lossy coupled package: the ground branch runs through a mutual-resistance
  // H source driven by a signal pin. Copies short it and drop the K and
  // capacitor couplings to other pins; the original keeps them.
  const lossyCopies = withParallelRailBalls({ source: lossy, balls })
    .split("\n")
    .filter((line) => line.includes("_BALL"))
    .map((line) => line.split(" ", 1)[0])
  assert.deepEqual(
    lossyCopies.filter((name) => name.endsWith("_BALL1") && name.includes("3")),
    [
      "VPKG3_BALL1",
      "VPKGS3_BALL1",
      "RPKG3_BALL1",
      "VHPKG3_1_BALL1",
      "LPKG3_BALL1",
      "CPKG3a_BALL1",
      "CPKG3b_BALL1",
    ],
  )
  assert.equal(lossyCopies.filter((name) => name.endsWith("_BALL2")).length, 6)
  assert.ok(!lossyCopies.some((name) => name.startsWith("K")))

  // Lossless package (no sense source): V2 has no branch of its own.
  const netlist = parseSpiceNetlist(lossless)
  assert.equal(
    packageRailBranch({ netlist, terminal: "REF2" }).dieNode,
    undefined,
  )
  assert.equal(
    packageRailBranch({ netlist, terminal: "REF0" }).dieNode,
    "PKGD2",
  )
  // Ideal inductors in parallel have no defined DC split, so a lossless
  // branch divides its inductance in place and copies only its shunts.
  const copied = withParallelRailBalls({ source: lossless, balls })
  assert.ok(copied.includes(`LPKG2 PKGS2 PKGD2 ${3.0000000000000004e-9 / 3}`))
  assert.ok(copied.includes("CPKG2a_BALL2 REF0 PKGD3 5e-13"))
  assert.ok(!copied.includes("VPKGS2_BALL"))

  // Both decks solve with the die at the board supply and no singular matrix.
  const solve = createNativeSolver({
    tools: { ngspice: process.env.NGSPICE_BIN || "ngspice" },
  })
  const cases = [
    {
      text: withPackageDieRails({ source: lossy, warnings: [] }).source,
      die: "die2",
    },
    { text: lossless, die: "pkgd2" },
  ]
  for (const { text, die } of cases) {
    const name = text.split("\n")[1].split(" ")[1]
    const deck = [
      "Merged package with parallel rail balls",
      withParallelRailBalls({ source: text, balls }),
      `XU in_a in_b vdd 0 vdd ${name}`,
      "VDD vdd 0 1.5",
      "VA in_a 0 0",
      "VB in_b 0 0",
      ".control",
      "op",
      `print v(xu.${die})`,
      "quit",
      ".endc",
      ".end",
    ].join("\n")
    const result = await solve({
      solver: "ngspice",
      files: { "rails.cir": deck },
      args: ["-n", "-b", "rails.cir"],
      outputFiles: [],
    })
    const output = `${result.stdout}${result.stderr}`
    assert.doesNotMatch(output, /singular|error|fatal|aborted/i)
    assert.match(result.stdout, /= 1\.500000e\+00/, die)
  }
})
