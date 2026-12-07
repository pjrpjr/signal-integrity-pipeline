import type { DieRailPair } from "../buffers"
import type { RailBinding, RailSettings } from "./power-delivery-rails"
import type { VoltageProbePlan } from "./types"

/** A probe before the assembly gives it its column in the capture. */
export type PowerDeliveryProbe = Omit<VoltageProbePlan, "column">

/** The instance node for a die rail, including a direct package terminal. */
function dieNode(rail: RailBinding): string {
  if (rail.dieNode.toLowerCase() === rail.terminal.toLowerCase())
    return rail.ballNode
  return `xibis${rail.modelIndex}.${rail.dieNode.toLowerCase()}`
}

/** Die voltages relative to the source return and across the local pair, plus per-port current. */
export function chipProbes({
  settings,
  bindings,
  pairs,
}: {
  settings: RailSettings
  bindings: readonly RailBinding[]
  pairs: readonly DieRailPair[]
}): PowerDeliveryProbe[] {
  const probes: PowerDeliveryProbe[] = []
  const i = settings.modelIndex
  for (const [k, pair] of pairs.entries()) {
    const power = bindings.find(
      (rail) => rail.dieNode.toLowerCase() === pair.power.toLowerCase(),
    )
    const ground = bindings.find(
      (rail) => rail.dieNode.toLowerCase() === pair.ground.toLowerCase(),
    )
    if (power === undefined || ground === undefined || power === ground)
      continue
    const referenceNode = power.returnNode ?? ground.boardNode
    for (const [role, rail] of [
      ["power", power],
      ["ground", ground],
      ["supply", power],
    ] as const) {
      let reference = referenceNode
      let referencePort: VoltageProbePlan["referenceSourceId"] = null
      if (referenceNode === ground.boardNode) referencePort = ground.port
      if (role === "supply") {
        reference = dieNode(ground)
        referencePort = ground.port
      }
      probes.push({
        simulationVoltageProbeId: `pdn_die_${role}_${i}_${k}`,
        name: `PDN_DIE_${role.toUpperCase()}_${i}_${k}`,
        signalSourceId: rail.port,
        signalNode: dieNode(rail),
        referenceSourceId: referencePort,
        referenceNode: reference,
        quantity: "rail_voltage",
        unit: "V",
      })
    }
  }
  for (const rail of bindings) {
    if (rail.currentNode === undefined) continue
    probes.push({
      simulationVoltageProbeId: `pdn_power_current_${i}_${rail.index}`,
      name: `PDN_POWER_CURRENT_${i}_${rail.index}`,
      signalSourceId: rail.port,
      signalNode: rail.currentNode,
      referenceSourceId: null,
      referenceNode: "0",
      quantity: "rail_current",
      unit: "A",
    })
  }
  return probes
}
