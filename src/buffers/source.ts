// Was src/model-source.ts. Messages and codes are byte-identical.
import { sha256 } from "../kernel"
import { fail } from "./diagnostics"
import type {
  IbisSources,
  LoadedModelSource,
  ModelSourceRequest,
} from "./types"

/** NUL is invalid in a file path. */
const NULL_CHARACTER = "\0"

/** ASCII characters that can continue a word after an HTML tag name. */
const WORD_CHARACTERS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_"

/** HTML tag used to identify assets served as HTML instead of model data. */
const HTML_OPENING_TAG = "<html"

/** ZIP archive headers begin with the ASCII characters P and K. */
const ZIP_SIGNATURE = [0x50, 0x4b]

/** Portable relative paths used by the explicit Node adapter as well as file maps. */
export function relativeFile(path: string): string {
  const invalidPath =
    !path ||
    ["\\", ":", NULL_CHARACTER].some((character) => path.includes(character)) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  if (invalidPath) {
    fail("file_path", `Expected a safe project-relative file path: ${path}`)
  }
  return path
}

/** Key supplied IBIS bytes by the declared project path or hosted URL. */
export function ibisSourceKey(
  asset: ModelSourceRequest["ibis_model_asset"],
): string {
  return asset.project_relative_path ?? asset.url
}

/** Detects common HTML document openings in place of IBIS text. */
function containsHtmlOpening(text: string): boolean {
  let opening = text.trimStart()
  if (opening.slice(0, "<!doctype".length).toLowerCase() === "<!doctype") {
    const rest = opening.slice("<!doctype".length)
    if (rest === rest.trimStart()) return false
    opening = `<${rest.trimStart()}`
  }
  if (
    opening.slice(0, HTML_OPENING_TAG.length).toLowerCase() !== HTML_OPENING_TAG
  )
    return false
  const next = opening[HTML_OPENING_TAG.length] ?? ""
  return next === "" || !WORD_CHARACTERS.includes(next)
}

/** Report an asset value whose runtime type cannot contain IBIS text or bytes. */
function failInvalidIbisSource(path: string): never {
  return fail("ibis_asset", `${path}: expected a string or Uint8Array`)
}

/** Model bytes that serialize as exact UTF-8 in exported solver inputs. */
class IbisModelBytes extends Uint8Array {
  /** Decode only when exporting captured model bytes as JSON. */
  toJSON(): string {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      this,
    )
  }
}

/** Frozen maps whose byte getters already return isolated copies. */
const capturedIbisSources = new WeakSet<Readonly<IbisSources>>()

/** Capture original bytes without decoding and give readers copies of byte views. */
export function captureIbisSources(
  sources: Readonly<IbisSources>,
): Readonly<IbisSources> {
  if (capturedIbisSources.has(sources)) return sources
  const prototype: unknown = sources && Object.getPrototypeOf(sources)
  if (!sources || (prototype !== Object.prototype && prototype !== null))
    fail("ibis_asset", "Expected a plain ibisSources dictionary")
  const ibisSources: IbisSources = Object.create(prototype)
  for (const assetPath of Object.keys(sources)) {
    const source = sources[assetPath]
    if (typeof source === "string") {
      Object.defineProperty(ibisSources, assetPath, {
        enumerable: true,
        value: source,
      })
      continue
    }
    let capturedBytes: Uint8Array | undefined
    if (source instanceof Uint8Array) capturedBytes = new Uint8Array(source)
    Object.defineProperty(ibisSources, assetPath, {
      enumerable: true,
      get() {
        if (!capturedBytes) return failInvalidIbisSource(assetPath)
        return new IbisModelBytes(capturedBytes)
      },
    })
  }
  capturedIbisSources.add(ibisSources)
  return Object.freeze(ibisSources)
}

/**
 * Validates the caller-supplied IBIS bytes for one model and records the SHA-256 evidence.
 */
export function loadModelSource({
  model,
  sources,
}: {
  model: ModelSourceRequest
  sources: IbisSources
}): LoadedModelSource {
  const asset = model.ibis_model_asset
  if (asset.project_relative_path !== undefined)
    relativeFile(asset.project_relative_path)
  const path = ibisSourceKey(asset)
  if (!sources || !Object.hasOwn(sources, path))
    fail("ibis_asset_missing", `Supply IBIS bytes for ${path} in ibisSources`)
  const source = sources[path]
  if (typeof source !== "string" && !(source instanceof Uint8Array))
    failInvalidIbisSource(path)
  let bytes: Uint8Array
  if (typeof source === "string") {
    bytes = new TextEncoder().encode(source)
  } else {
    bytes = source
  }
  if (ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    fail(
      "ibis_asset",
      "IBIS asset must be a plain .ibs file; extract ZIP archives explicitly",
    )
  }
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes)
  if (containsHtmlOpening(text))
    fail("ibis_asset", "IBIS asset contains HTML instead of model data")
  const id = model.pipelineId
  const sourceSha256 = sha256(bytes)
  const ibsFile = `inputs/ibis/${id}.ibs`
  return {
    text,
    bytes,
    evidence: {
      simulationIbisModelId: id,
      ibisModelAsset: asset,
      resolvedFrom: "provided",
      ibsFile,
      sourceSha256,
      rawSourceFile: ibsFile,
      rawSourceSha256: sourceSha256,
    },
  }
}
