import { test } from "bun:test"
import assert from "node:assert/strict"
import { sha256 } from "../../../src/kernel"
import { byteLaneDeck } from "../../fixtures/power-delivery"

/** The byte lane's deck from #199 (package die rails, no board network), byte for byte. */
const PACKAGE_RAILS_DECK_SHA256 =
  "31dc21e58c000b7d02ed570e1885cf296cd269a3d1b979c800058abfca5d1053"

test("an omitted or empty power-delivery network leaves the deck byte-identical", async () => {
  const omitted = await byteLaneDeck({})
  assert.equal(sha256(omitted.deck), PACKAGE_RAILS_DECK_SHA256)
  const empty = await byteLaneDeck({
    powerDelivery: { supplies: {}, chips: {} },
  })
  assert.equal(empty.deck, omitted.deck)
}, 60_000)
