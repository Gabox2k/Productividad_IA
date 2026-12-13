import test from "node:test"
import assert from "node:assert/strict"
import worker, { Buzon } from "./worker.mjs"

const origen = "https://gabox2k.github.io"
const endpoint = "https://analizador.example/analizar"
const jpeg = Buffer.from("/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCmADJc/9k=", "base64")
const maximo = { pothole: true, size: "large", depth: "deep", location: "center of traffic lane", damage: "large broken surface area" }

function bindings(resultado) {
  return {
    LIMITE_FOTOS: { limit: async () => ({ success: true }) },
    AI: { run: async () => ({ choices: [{ message: { content: JSON.stringify(resultado) } }] }) },
  }
}
function solicitud(body = jpeg, origin = origen, contentType = "image/jpeg") {
  return new Request(endpoint, { method: "POST", body, headers: { Origin: origin, "Content-Type": contentType } })
}

test("envía un único JPEG al modelo y puntúa con los criterios de la versión local", async t => {
  const env = bindings(maximo)
  const modelo = t.mock.method(env.AI, "run")
  const res = await worker.fetch(solicitud(), env)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), origen)
  const { analisis } = await res.json()
  assert.equal(analisis.nivel_peligro, 10)
  assert.equal(analisis.categoria, "CRÍTICO")
  assert.match(analisis.descripcion, /grande/)
  assert.equal(modelo.mock.callCount(), 1)
  const [id, parametros] = modelo.mock.calls[0].arguments
  assert.equal(id, "@cf/google/gemma-4-26b-a4b-it")
  const imagen = parametros.messages[1].content.find(item => item.type === "image_url")
  assert.equal(imagen.image_url.url, "data:image/jpeg;base64," + jpeg.toString("base64"))
})

test("rechaza una foto sin bache y distingue una respuesta incompleta del modelo", async () => {
  const sinBache = await worker.fetch(solicitud(), bindings({ pothole: false }))
  assert.equal(sinBache.status, 422)
  assert.equal((await sinBache.json()).codigo, "SIN_BACHE")
  const incompleta = await worker.fetch(solicitud(), bindings({ pothole: true, size: "tiny" }))
  assert.equal(incompleta.status, 503)
  assert.equal((await incompleta.json()).codigo, "IA_NO_DISPONIBLE")
})

test("distingue el límite por conexión, la cuota diaria y la saturación del modelo", async t => {
  const env = bindings(maximo)
  env.LIMITE_FOTOS.limit = async () => ({ success: false })
  const run = t.mock.method(env.AI, "run")
  const limite = await worker.fetch(solicitud(), env)
  assert.equal(run.mock.callCount(), 0)
  assert.equal(limite.status, 429)
  assert.equal(limite.headers.get("Retry-After"), "60")
  assert.equal((await limite.json()).codigo, "DEMASIADAS_SOLICITUDES")

  env.LIMITE_FOTOS.limit = async () => ({ success: true })
  env.AI.run = async () => { throw Object.assign(new Error("Account limited"), { internalCode: 3036 }) }
  const diario = await worker.fetch(solicitud(), env)
  assert.equal(diario.status, 429)
  assert.ok(Number(diario.headers.get("Retry-After")) > 0)
  assert.equal((await diario.json()).codigo, "CUPO_DIARIO")
  env.AI.run = async () => { throw new Error("3040: Capacity temporarily exceeded") }
  const saturado = await worker.fetch(solicitud(), env)
  assert.equal(saturado.status, 503)
  assert.equal((await saturado.json()).codigo, "IA_NO_DISPONIBLE")
})

test("controla CORS y rechaza solicitudes inválidas antes de llamar al modelo", async t => {
  const env = bindings(maximo)
  const modelo = t.mock.method(env.AI, "run")
  const preflight = await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers: { Origin: origen } }), env)
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origen)
  for (const origin of ["https://otro.github.io", "http://localhost:5173", "null"]) {
    const res = await worker.fetch(solicitud(jpeg, origin), env)
    assert.equal(res.status, 403)
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), null)
  }
  assert.equal((await worker.fetch(solicitud(jpeg, origen, "image/png"), env)).status, 415)
  assert.equal((await worker.fetch(solicitud(Buffer.from("dañado")), env)).status, 400)
  assert.equal((await worker.fetch(solicitud(new Uint8Array(1024 * 1024 + 1)), env)).status, 413)
  assert.equal(modelo.mock.callCount(), 0)
})

// Simula el almacenamiento SQL del Durable Object con un arreglo en memoria.
function buzonEnMemoria() {
  const filas = []
  const sql = {
    exec(consulta, ...p) {
      let resultado = []
      if (consulta.startsWith("SELECT COUNT")) resultado = [{ n: filas.length }]
      else if (consulta.startsWith("INSERT")) filas.push({ id: p[0], creado_en: p[1], datos: p[2], foto: p[3] })
      else if (consulta.startsWith("SELECT id")) resultado = filas.map(({ foto, ...resto }) => resto)
      else if (consulta.startsWith("SELECT foto")) resultado = filas.filter(f => f.id === p[0])
      else if (consulta.startsWith("DELETE")) filas.splice(filas.findIndex(f => f.id === p[0]) >>> 0, 1)
      return { one: () => resultado[0], toArray: () => resultado }
    },
  }
  const instancia = new Buzon({ storage: { sql } })
  return { filas, idFromName: () => "principal", get: () => ({ fetch: (url, init) => instancia.fetch(new Request(url, init)) }) }
}

function formulario(campos = {}) {
  const datos = new FormData()
  datos.append("foto", new Blob([jpeg], { type: "image/jpeg" }), "foto.jpg")
  for (const [campo, valor] of Object.entries({ direccion: "Calle Palma", latitud: "-25.28", longitud: "-57.63", comentario: "Rompió una llanta", ...campos })) {
    datos.append(campo, valor)
  }
  return datos
}

async function reporte(env, datos = formulario(), origin = origen) {
  const cuerpo = new Request(endpoint, { method: "POST", body: datos })
  const bytes = await cuerpo.arrayBuffer()
  return worker.fetch(new Request(endpoint.replace("analizar", "reportes"), {
    method: "POST", body: bytes,
    headers: { Origin: origin, "Content-Type": cuerpo.headers.get("Content-Type"), "Content-Length": String(bytes.byteLength) },
  }), env)
}

function sincronizacion(ruta, metodo = "GET", clave = "clave-secreta") {
  return new Request("https://analizador.example/sincronizar" + ruta, { method: metodo, headers: { Authorization: "Bearer " + clave } })
}

test("guarda en el buzón solo los reportes con bache y el backend local los retira con la clave", async () => {
  const env = { ...bindings(maximo), BUZON: buzonEnMemoria(), SYNC_TOKEN: "clave-secreta" }
  const creado = await reporte(env)
  assert.equal(creado.status, 201)
  const { id, analisis } = await creado.json()
  assert.equal(analisis.categoria, "CRÍTICO")
  assert.equal(env.BUZON.filas.length, 1)

  const sinBache = await reporte({ ...env, ...bindings({ pothole: false }), BUZON: env.BUZON })
  assert.equal(sinBache.status, 422)
  assert.equal(env.BUZON.filas.length, 1)
  assert.equal((await reporte(env, formulario({ latitud: "200" }))).status, 400)
  assert.equal((await reporte(env, formulario(), "https://otro.github.io")).status, 403)

  assert.equal((await worker.fetch(sincronizacion("", "GET", "otra"), env)).status, 401)
  assert.equal((await worker.fetch(sincronizacion("", "GET"), { ...env, SYNC_TOKEN: undefined })).status, 401)
  const lista = await (await worker.fetch(sincronizacion(""), env)).json()
  assert.deepEqual(lista.reportes.map(r => [r.id, r.direccion, r.latitud, r.comentario, r.analisis.nivel_peligro]),
    [[id, "Calle Palma", -25.28, "Rompió una llanta", 10]])
  const foto = await worker.fetch(sincronizacion("/" + id + "/foto"), env)
  assert.equal(foto.headers.get("Content-Type"), "image/jpeg")
  assert.deepEqual(Buffer.from(await foto.arrayBuffer()), jpeg)
  assert.equal((await worker.fetch(sincronizacion("/" + id, "DELETE"), env)).status, 204)
  assert.equal(env.BUZON.filas.length, 0)
})
