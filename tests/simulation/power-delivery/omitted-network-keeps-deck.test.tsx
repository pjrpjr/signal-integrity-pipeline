import { test } from "bun:test"
import assert from "node:assert/strict"
import { sha256 } from "../../../src/kernel"
import { byteLaneDeck } from "../../fixtures/power-delivery"

/** The byte lane's deck from #199 (package die rails, no board network), byte for byte. */
const PACKAGE_RAILS_DECK_SHA256 =
  "d0958eac9c622d0bef83fd4441c0b1a77975fff8f4fb68636db0f4552675124e"

test("an omitted or empty power-delivery network leaves the deck byte-identical", async () => {
  const omitted = await byteLaneDeck({})
  assert.equal(sha256(omitted.deck), PACKAGE_RAILS_DECK_SHA256)
  const empty = await byteLaneDeck({
    powerDelivery: { supplies: {}, chips: {} },
  })
  assert.equal(empty.deck, omitted.deck)
}, 60_000)
