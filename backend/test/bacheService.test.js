const { test } = require("node:test")
const assert = require("node:assert/strict")
const axios = require("axios")
const sharp = require("sharp")
const { analizarBache } = require("../services/bacheService")

const imagen = sharp({
  create: { width: 32, height: 32, channels: 3, background: "gray" },
}).png().toBuffer()

const minimo = {
  size: "tiny", depth: "barely visible", location: "road edge or shoulder", damage: "isolated small crack",
}
const maximo = {
  size: "large", depth: "deep", location: "center of traffic lane", damage: "large broken surface area",
}

// Un string representa contenido textual tal como llega en message.content.
function simularOllama(t, ...respuestas) {
  return t.mock.method(axios, "post", async () => {
    assert.ok(respuestas.length, "Consulta inesperada a Ollama")
    const respuesta = respuestas.shift()
    const content = typeof respuesta === "string" ? respuesta : JSON.stringify(respuesta)
    return { data: { message: { content } } }
  })
}

test("descarta la imagen sin bache antes de pedir los atributos", async t => {
  const post = simularOllama(t, { pothole: false })
  assert.equal(await analizarBache(await imagen, false), null)
  assert.equal(post.mock.callCount(), 1)
})

test("requiere una detección booleana con la estructura exacta", async t => {
  simularOllama(t, "", { pothole: "false" }, { pothole: true, size: "large" })
  t.mock.method(console, "error", () => {})
  for (let i = 0; i < 3; i++) {
    await assert.rejects(analizarBache(await imagen, false), /No se pudo verificar/)
  }
})

test("conserva ambos extremos de la escala heurística", async t => {
  simularOllama(t, { pothole: true }, minimo, { pothole: true }, maximo)
  const bajo = await analizarBache(await imagen, false)
  const critico = await analizarBache(await imagen, false)
  assert.deepEqual([bajo.nivel_peligro, bajo.categoria], [1, "BAJO"])
  assert.deepEqual([critico.nivel_peligro, critico.categoria], [10, "CRÍTICO"])
})

test("evalúa el tamaño y la profundidad por separado de las palabras del daño", async t => {
  const atributos = { ...minimo, depth: "moderate", damage: "large broken surface area" }
  const post = simularOllama(t, { pothole: true }, atributos)
  const resultado = await analizarBache(await imagen, false)
  assert.equal(resultado.nivel_peligro, 5)
  assert.equal(resultado.categoria, "MEDIO")
  assert.match(resultado.dimension_estimada, /Diminuto/)
  assert.match(resultado.profundidad_estimada, /Moderada/)
  assert.match(resultado.descripcion, /superficie grande fracturada/)
  const formato = post.mock.calls[1].arguments[1].format
  assert.ok(formato.properties.size.enum.includes("tiny"))
  assert.deepEqual(formato.required, ["size", "depth", "location", "damage"])
})

const invalidos = [
  ["vacía", ""],
  ["en texto libre", "SIZE: tiny\nDEPTH: shallow\nLOCATION: side lane\nDAMAGE: crumbled edges"],
  ["parcial", { size: "medium" }],
  ["con un valor de otro atributo", { ...minimo, size: minimo.damage }],
  ["con un valor nulo", { ...minimo, location: null }],
  ["con campos adicionales", { ...minimo, nota: "large" }],
]
for (const [caso, respuesta] of invalidos) {
  test(`rechaza la descripción ${caso} sin asignarle puntaje`, async t => {
    simularOllama(t, { pothole: true }, respuesta)
    t.mock.method(console, "error", () => {})
    await assert.rejects(analizarBache(await imagen, false), /No se pudo interpretar/)
  })
}
