import { createNativeSolver } from "../../src/adapters"
import { RoutedPipelineSolver } from "../../src/pipeline"
import type { PowerDeliveryNetwork } from "../../src/simulation"
import { renderSsnByteLane } from "./ssn-byte-lane"

/** Nominal die power of the synthetic driver model, relative to simulation ground. */
const POWER_VOLTS = 1.5

/**
 * A lumped board power-delivery network with typical, hand-picked values: no extra
 * on-die decoupling beyond the buffers' C_comp, one 0.6 nH via per rail ball, a
 * 150 pF plane pair, eight 100 nF and two 10 uF decoupling capacitors, and a
 * regulator with 2 milliohm and 5 nH output impedance.
 */
export const BOARD_POWER_DELIVERY: PowerDeliveryNetwork = {
  regulator: { resistanceOhm: 0.002, inductanceH: 5e-9 },
  plane: {
    capacitanceF: 150e-12,
    resistanceOhm: 0.001,
    spreadingInductanceH: 50e-12,
  },
  balls: { power: 1, ground: 1 },
  via: { count: 1, resistanceOhm: 0.001, inductanceH: 0.6e-9 },
  decouplingCapacitors: [
    {
      count: 8,
      capacitanceF: 100e-9,
      seriesResistanceOhm: 0.03,
      seriesInductanceH: 0.6e-9,
    },
    {
      count: 2,
      capacitanceF: 10e-6,
      seriesResistanceOhm: 0.005,
      seriesInductanceH: 1e-9,
    },
  ],
}

/** Largest distance of the driver's die power from its supply and of its die ground from 0 V. */
export interface DieRailNoise {
  droopVolts: number
  bounceVolts: number
}

/** Run the eight-lane board through ngspice behind this network and measure the driver's die rails. */
export async function measureDieRailNoise({
  switchingLaneCount,
  powerDelivery,
}: {
  switchingLaneCount: number
  powerDelivery: PowerDeliveryNetwork
}): Promise<DieRailNoise> {
  const board = await renderSsnByteLane({ switchingLaneCount })
  const pipeline = new RoutedPipelineSolver({
    input: { ...board, powerDelivery },
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  await pipeline.solveAsync()
  const [capture] = pipeline.stageOutput("ChannelTransientAnalysisSolver").value
  const power = capture.probes.find(({ name }) => name === "PDN_DIE_POWER_0_0")
  const ground = capture.probes.find(
    ({ name }) => name === "PDN_DIE_GROUND_0_0",
  )
  if (power === undefined || ground === undefined)
    throw new Error("missing die rail probes")
  return {
    droopVolts: Math.max(
      ...power.voltageLevels.map((volts) => Math.abs(POWER_VOLTS - volts)),
    ),
    bounceVolts: Math.max(...ground.voltageLevels.map(Math.abs)),
  }
}
