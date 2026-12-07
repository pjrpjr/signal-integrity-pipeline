import { readFile, realpath } from "node:fs/promises"
import { resolve } from "node:path"
import type { CircuitJson } from "../board"
import { type IbisSources, ibisSourceKey } from "../buffers"
import { fail } from "./diagnostics"
import { contained, relativeFile } from "./paths"

/** Load local files inside baseDir and use the supplied fetcher for hosted models. */
export async function loadIbisSources({
  circuitJson,
  baseDir,
  fetchRemote,
}: {
  circuitJson: CircuitJson
  baseDir: string
  fetchRemote?: (url: string) => Promise<Response>
}): Promise<IbisSources> {
  const root = await realpath(baseDir)
  const sources: IbisSources = Object.create(null)
  for (const record of circuitJson) {
    if (record.type !== "simulation_ibis_model") continue
    const asset = record.ibis_model_asset
    const key = ibisSourceKey(asset)
    if (Object.hasOwn(sources, key)) continue
    if (asset.project_relative_path !== undefined) {
      const target = await realpath(resolve(root, relativeFile(key)))
      sources[key] = await readFile(contained({ root, path: target }))
      continue
    }
    if (!fetchRemote)
      fail(
        "ibis_asset_missing",
        `Supply a fetcher for hosted IBIS model ${key}`,
      )
    const protocol = new URL(key).protocol
    if (protocol !== "http:" && protocol !== "https:")
      fail("ibis_asset", `Expected an HTTP(S) IBIS URL: ${key}`)
    const response = await fetchRemote(key)
    if (!response.ok)
      fail(
        "ibis_asset",
        `Could not load IBIS model ${key} (HTTP ${response.status})`,
      )
    sources[key] = new Uint8Array(await response.arrayBuffer())
  }
  return sources
}
