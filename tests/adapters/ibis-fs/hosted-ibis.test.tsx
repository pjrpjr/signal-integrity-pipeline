import { test } from "bun:test"
import assert from "node:assert/strict"
import { simulation } from "@tscircuit/core"
import { loadIbisSources } from "../../../src/adapters"
import { renderSignals } from "../../fixtures/signal-render"

test("load hosted IBIS bytes once for two TSX declarations", async () => {
  const url = "https://example.com/chip.ibs"
  const circuitJson = await renderSignals({
    tree: (
      <board routingDisabled>
        <chip
          name="U1"
          pcbX={-4}
          footprint="soic4"
          pinLabels={{ pin1: "DQ" }}
        />
        <chip name="U2" pcbX={4} footprint="soic4" pinLabels={{ pin1: "DQ" }} />
        <simulation.ibismodel
          componentRef=".U1"
          ibisModelUrl={url}
          ibisComponentName="CHIP"
          ibisPinNameToPortLabel={{ "1": "DQ" }}
        />
        <simulation.ibismodel
          componentRef=".U2"
          ibisModelUrl={url}
          ibisComponentName="CHIP"
          ibisPinNameToPortLabel={{ "1": "DQ" }}
        />
      </board>
    ),
  })
  const input = { circuitJson, baseDir: import.meta.dir }
  await assert.rejects(loadIbisSources(input), /ibis_asset_missing/)

  const text = "[IBIS Ver] 4.2\n[End]\n"
  const requested: string[] = []
  const sources = await loadIbisSources({
    ...input,
    fetchRemote: async (source) => {
      requested.push(source)
      return new Response(text)
    },
  })
  assert.deepEqual(requested, [url])
  assert.deepEqual(Object.keys(sources), [url])
  assert.equal(new TextDecoder().decode(sources[url] as Uint8Array), text)

  await assert.rejects(
    loadIbisSources({
      ...input,
      fetchRemote: async () => new Response(null, { status: 404 }),
    }),
    /ibis_asset.*HTTP 404/,
  )
})
