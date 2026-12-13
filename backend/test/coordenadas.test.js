const { test } = require("node:test")
const assert = require("node:assert/strict")
const { leerCoordenadas } = require("../services/geoService")

test("el GPS acepta el ecuador, los límites inclusivos y los grados decimales", () => {
  assert.deepEqual(leerCoordenadas("-90", "180"), { lat: -90, lon: 180 })
  assert.deepEqual(leerCoordenadas(90, -180), { lat: 90, lon: -180 })
  assert.deepEqual(leerCoordenadas("0", "0"), { lat: 0, lon: 0 })
  assert.deepEqual(leerCoordenadas(" -25.2637 ", "-57.5759"), { lat: -25.2637, lon: -57.5759 })
})

test("el GPS rechaza coordenadas imposibles, parciales o mal formadas", () => {
  for (const [lat, lon] of [
    [999, 999], [90.001, 0], [-90.001, 0], [0, 180.001], [0, -180.001],
    [undefined, "0"], ["0", ""], ["   ", "0"], ["-25abc", "-57"],
    ["Infinity", "0"], ["0", NaN], [["1", "2"], "0"], [null, null],
  ]) {
    assert.equal(leerCoordenadas(lat, lon), null, `GPS inválido (${lat}, ${lon})`)
  }
})
