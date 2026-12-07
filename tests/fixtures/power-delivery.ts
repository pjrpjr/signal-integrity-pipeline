import { createNativeSolver } from "../../src/adapters"
import { RoutedPipelineSolver } from "../../src/pipeline"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
  RoutedCapture,
  RoutedDeck,
  SupplyPowerDelivery,
} from "../../src/simulation"
import { renderSsnByteLane, type SsnByteLaneOptions } from "./ssn-byte-lane"

/** Nominal die power of the synthetic driver model, relative to simulation ground. */
export const POWER_VOLTS = 1.5
/** Package resistance of every pin of the byte-lane model (`R_pkg 0.05`). */
export const PACKAGE_RESISTANCE_OHM = 0.05

/**
 * Hand-picked board network behind the byte lane's VDD net: a regulator with
 * 2 milliohm and 5 nH output impedance, a 150 pF plane pair, and eight 100 nF
 * and two 10 uF decoupling capacitors.
 */
export const BOARD_SUPPLY: SupplyPowerDelivery = {
  regulator: { resistanceOhm: 0.002, inductanceH: 5e-9 },
  plane: { capacitanceF: 150e-12, seriesResistanceOhm: 0.001 },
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

/** One ball per mapped rail pin, one 0.6 nH via per ball and 50 pH of plane spreading. */
export const DRIVER_CHIP: ChipPowerDelivery = {
  balls: { power: 1, ground: 1 },
  via: { count: 1, resistanceOhm: 0.001, inductanceH: 0.6e-9 },
  powerSpreadingInductanceH: 50e-12,
}

/** The driver chip (TX) behind the board network; the receiver keeps ideal board rails. */
export const BOARD_POWER_DELIVERY: PowerDeliveryNetwork = {
  supplies: { VDD: BOARD_SUPPLY },
  chips: { TX: DRIVER_CHIP },
}

/** Build the byte lane's deck without running ngspice. */
export async function byteLaneDeck({
  powerDelivery,
  ...options
}: SsnByteLaneOptions & {
  powerDelivery?: PowerDeliveryNetwork
}): Promise<RoutedDeck> {
  const board = await renderSsnByteLane(options)
  const pipeline = new RoutedPipelineSolver({
    input: { ...board, powerDelivery },
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  pipeline.solveUntilStage("ChannelTransientAnalysisSolver")
  const [deck] = pipeline.stageOutput("ChannelNetworkAssemblySolver").value
  return deck
}

/** Run the byte lane through ngspice, optionally behind a power-delivery network. */
export async function byteLaneCapture({
  powerDelivery,
  ...options
}: SsnByteLaneOptions & {
  powerDelivery?: PowerDeliveryNetwork
}): Promise<RoutedCapture> {
  const board = await renderSsnByteLane(options)
  const pipeline = new RoutedPipelineSolver({
    input: { ...board, powerDelivery },
    context: { runSolver: createNativeSolver(), progress: () => undefined },
  })
  await pipeline.solveAsync()
  const [capture] = pipeline.stageOutput("ChannelTransientAnalysisSolver").value
  return capture
}

/** The samples of one named probe. */
export function probeLevels({
  capture,
  name,
}: {
  capture: RoutedCapture
  name: string
}): readonly number[] {
  const probe = capture.probes.find((candidate) => candidate.name === name)
  if (probe === undefined) throw new Error(`missing probe ${name}`)
  return probe.voltageLevels
}

/** Signed die rail noise: how far die power falls below its supply and die ground rises above 0 V. */
export interface DieRailNoise {
  droopVolts: number
  bounceVolts: number
}

/** The driver's signed die power droop and die ground bounce. */
export function driverRailNoise(capture: RoutedCapture): DieRailNoise {
  const power = probeLevels({ capture, name: "PDN_DIE_POWER_0_0" })
  const ground = probeLevels({ capture, name: "PDN_DIE_GROUND_0_0" })
  return {
    droopVolts: POWER_VOLTS - Math.min(...power),
    bounceVolts: Math.max(...ground),
  }
}

/** Termination of every receiver pin in the known-load runs. */
export const TERMINATION_OHM = 50
/** Regulator resistance in the known-load runs, large enough to give a clear DC drop. */
export const KNOWN_LOAD_REGULATOR_OHM = 0.2

/** Settled DC values of the known-load run: every lane driven high into its termination. */
export interface KnownLoad {
  /** The driver's power ball current probe, positive from the plane into the chip. */
  currentAmps: number
  /** The sum of the termination currents, read from the receiver voltages. */
  loadAmps: number
  /** How far die power sits below the supply. */
  dropVolts: number
  /** The driver's die ground voltage. */
  groundVolts: number
}

/**
 * Drive all eight lanes high into 50 ohm terminations behind `chip` and a
 * supply with a 0.2 ohm regulator, then read the last sample. The load current
 * returns through the terminations to board ground, not the driver's ground ball.
 */
export async function knownLoad({
  chip,
  pullupClamps,
}: {
  chip: ChipPowerDelivery
  pullupClamps?: boolean
}): Promise<KnownLoad> {
  const capture = await byteLaneCapture({
    pattern: "1",
    pullupClamps,
    quietPattern: "1",
    terminationOhm: TERMINATION_OHM,
    powerDelivery: {
      supplies: {
        VDD: {
          ...BOARD_SUPPLY,
          regulator: {
            ...BOARD_SUPPLY.regulator,
            resistanceOhm: KNOWN_LOAD_REGULATOR_OHM,
          },
        },
      },
      chips: { TX: chip },
    },
  })
  const last = capture.timestampsSeconds.length - 1
  const receivers = capture.probes.filter(
    ({ name, quantity }) => quantity === undefined && name.endsWith("_0"),
  )
  const loadAmps = receivers.reduce(
    (sum, { voltageLevels }) => sum + voltageLevels[last] / TERMINATION_OHM,
    0,
  )
  const current = probeLevels({ capture, name: "PDN_POWER_CURRENT_0_0" })
  const power = probeLevels({ capture, name: "PDN_DIE_POWER_0_0" })
  const ground = probeLevels({ capture, name: "PDN_DIE_GROUND_0_0" })
  return {
    currentAmps: current[last],
    loadAmps,
    dropVolts: POWER_VOLTS - power[last],
    groundVolts: ground[last],
  }
}
