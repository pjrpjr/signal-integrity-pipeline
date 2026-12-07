import { test } from "bun:test"
import assert from "node:assert/strict"
import type { SupplyPowerDelivery } from "../../../src"
import { createNativeSolver } from "../../../src/adapters"
import { BOARD_SUPPLY, byteLaneDeck } from "../../fixtures/power-delivery"

/** Sample the regulator, plane and decoupler impedances at the same frequency. */
const FREQUENCY_HZ = 20e6
const OMEGA = 2 * Math.PI * FREQUENCY_HZ

/** Magnitude of the inverse of the summed admittances of the parallel RLC branches. */
function expectedImpedance(supply: SupplyPowerDelivery): number {
  const { regulator, plane, decouplingCapacitors } = supply
  const branches = [
    { r: regulator.resistanceOhm, x: OMEGA * regulator.inductanceH },
    { r: plane.seriesResistanceOhm, x: -1 / (OMEGA * plane.capacitanceF) },
    ...decouplingCapacitors.map((group) => ({
      r: group.seriesResistanceOhm / group.count,
      x:
        (OMEGA * group.seriesInductanceH - 1 / (OMEGA * group.capacitanceF)) /
        group.count,
    })),
  ]
  let real = 0
  let imaginary = 0
  for (const { r, x } of branches) {
    const squaredMagnitude = r * r + x * x
    real += r / squaredMagnitude
    imaginary -= x / squaredMagnitude
  }
  return 1 / Math.hypot(real, imaginary)
}

test("adding only board decoupling gives the calculated plane impedance", async () => {
  const solve = createNativeSolver()
  const impedances: number[] = []
  for (const supply of [
    { ...BOARD_SUPPLY, decouplingCapacitors: [] },
    BOARD_SUPPLY,
  ]) {
    const compiled = await byteLaneDeck({
      powerDelivery: { supplies: { VDD: supply }, chips: {} },
    })
    const plane = compiled.deck
      .split("\n")
      .filter((line) => line.slice(1).startsWith("PDNPLANE0"))
    const { supplies } = compiled.evidence.powerDelivery as {
      supplies: readonly { supplyNode: string; returnNode: string }[]
    }
    const [{ supplyNode, returnNode }] = supplies
    assert.equal(returnNode, "0")
    // Drive just the actual stamped board branch with 1 A. The measured
    // AC-voltage magnitude in volts is then its impedance magnitude in ohms.
    const deck = [
      "Board plane impedance",
      `VSET ${supplyNode} 0 0`,
      "IAC 0 PDNPLANE0 AC 1",
      ...plane,
      ".control",
      `ac lin 1 ${FREQUENCY_HZ} ${FREQUENCY_HZ}`,
      "print vm(pdnplane0)",
      "quit",
      ".endc",
      ".end",
    ].join("\n")
    const result = await solve({
      solver: "ngspice",
      files: { "plane.cir": deck },
      args: ["-n", "-b", "plane.cir"],
      outputFiles: [],
    })
    const printed = result.stdout
      .split("\n")
      .find((line) => line.startsWith("vm(pdnplane0) = "))
    assert.ok(printed, result.stdout)
    const measured = Number(printed.split("=")[1])
    const expected = expectedImpedance(supply)
    assert.ok(
      Math.abs(measured - expected) < expected * 1e-5,
      `${measured} Ω vs ${expected} Ω`,
    )
    impedances.push(measured)
  }
  assert.ok(impedances[1] < impedances[0] / 2)
}, 60_000)
