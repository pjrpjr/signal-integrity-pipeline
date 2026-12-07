import {
  type CircuitJson,
  type SimulationPcbTransientChannelSimulation,
  type SourcePortId,
  validateCircuitRecords,
} from "../../board"
import { captureIbisSources, type IbisSources } from "../../buffers"
import { type SafeId, safeId, snapshot } from "../../kernel"
import type { DielectricMaterials } from "../../rlgc"
import {
  type PowerDeliveryNetwork,
  validatePowerDeliveryNetwork,
} from "../../simulation"
import { listChannelSimulations, validateNearbyGapMm } from "../signals"

/** Board and model sources supplied to channel simulation planning. */
export interface TransientChannelSimulationPlanInput {
  readonly circuitJson: CircuitJson
  readonly ibisSources: Readonly<IbisSources>
  readonly nearbyGapMm?: number
  readonly captureDrivers?: boolean
  readonly disabledAggressorPorts?: readonly SourcePortId[]
  readonly materials?: DielectricMaterials
  /** Board power-delivery network behind the listed chips' rail balls; omitted keeps ideal board rails. */
  readonly powerDelivery?: PowerDeliveryNetwork
}

/** A named simulation declaration and its validated artifact ID. */
export interface ValidatedChannelSimulation {
  channelSimulation: SimulationPcbTransientChannelSimulation
  simulationPcbTransientChannelSimulationId: SafeId
}

/** Validated nearby copper gap and ordered declarations after board validation. */
export interface ValidatedBoard {
  nearbyGapMm: number
  channelSimulations: ValidatedChannelSimulation[]
}

/** Check the board and radius once for all channel simulations, including empty boards. */
export function validatePlanningBoard({
  circuitJson,
  nearbyGapMm,
}: TransientChannelSimulationPlanInput): ValidatedBoard {
  validateCircuitRecords(circuitJson)
  const channelSimulations = listChannelSimulations(circuitJson).map(
    (channelSimulation) => ({
      channelSimulation,
      simulationPcbTransientChannelSimulationId: safeId({
        raw: channelSimulation.simulation_pcb_transient_channel_simulation_id,
        field: "simulationPcbTransientChannelSimulationId",
      }),
    }),
  )
  return {
    channelSimulations,
    nearbyGapMm: validateNearbyGapMm(nearbyGapMm),
  }
}

/** Isolate the board while leaving IBIS validation to the referenced model loader. */
export function capturePlanInput(
  input: TransientChannelSimulationPlanInput,
): TransientChannelSimulationPlanInput {
  if (input.powerDelivery !== undefined)
    validatePowerDeliveryNetwork(input.powerDelivery)
  return Object.freeze({
    circuitJson: structuredClone(input.circuitJson),
    nearbyGapMm: input.nearbyGapMm,
    captureDrivers: input.captureDrivers,
    disabledAggressorPorts: snapshot(input.disabledAggressorPorts),
    materials: snapshot(input.materials),
    powerDelivery: snapshot(input.powerDelivery),
    ibisSources: captureIbisSources(input.ibisSources),
  })
}
