import { test } from "bun:test"
import assert from "node:assert/strict"
import { endpointPorts } from "../../../src/board"
import { ParallelBus, parallelBusSources } from "../../fixtures/parallel-bus"
import {
  prepareChannelSimulations,
  renderSignals,
} from "../../fixtures/signal-render"

test("channels sharing one PRBS seed switch in the same direction at the same time", async () => {
  const circuit = await renderSignals({
    tree: (
      <ParallelBus
        pattern="prbs7"
        neighbourPattern="prbs7"
        seed={5}
        aggressorDisabled
      />
    ),
  })
  const [prepared] = prepareChannelSimulations({
    circuit,
    sources: parallelBusSources,
  })
  const { stimuli } =
    prepared.controls[
      prepared.channelSimulation.simulation_pcb_transient_channel_simulation_id
    ]
  const lanes = prepared.driverReceiverChannels.map((channel) => {
    const [port] = endpointPorts(channel.driver)
    const stimulus = stimuli.find((entry) => entry.source_port_id === port)
    assert.ok(stimulus)
    return stimulus
  })
  assert.equal(lanes.length, 2)
  const [first, second] = lanes
  assert.ok(first.transmission_pattern.bits.includes("01"))
  assert.equal(
    second.transmission_pattern.bits,
    first.transmission_pattern.bits,
  )
  assert.equal(second.initial_state, first.initial_state)
  assert.equal(second.start_time_ms, first.start_time_ms)
  assert.equal(second.bit_duration_ms, first.bit_duration_ms)
})
