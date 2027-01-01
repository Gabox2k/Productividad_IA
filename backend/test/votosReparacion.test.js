const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

process.env.DATABASE_URL = "pglite:memoria"

test("una reparación se decide con los votos de varios vecinos distintos", async (t) => {
  delete process.env.VOTOS_CONFIRMACION
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-votos-"))
  let db
  t.after(async () => {
    await db?.cerrar()
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of ["config/rutas.js", "db/database.js", "db/reportesRepo.js"]) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  db = require(path.join(copia, "db/database.js"))
  const repo = require(path.join(copia, "db/reportesRepo.js"))
  assert.equal(repo.VOTOS_NECESARIOS, 3)

  const crearUsuario = async (...datos) =>
    (await db.uno("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, 'x', $3) RETURNING id", datos)).id
  const trabajador = await crearUsuario("T", "t@example.test", "trabajador")
  const vecinos = []
  for (const n of [1, 2, 3, 4]) vecinos.push(await crearUsuario(`V${n}`, `v${n}@example.test`, "usuario"))
  const { id } = await repo.crear({
    usuario_id: vecinos[0], archivo_path: "x.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: -25, longitud: -57,
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
  })
  const votar = (usuario, voto) => repo.votar(id, usuario, voto)

  // Sin reparación no hay nada que votar.
  assert.equal((await votar(vecinos[0], "reparado")).error, "cerrada")
  await repo.marcarReparado(id, { usuario_id: trabajador })

  // Quien reparó no puede confirmar su propio trabajo.
  assert.equal((await votar(trabajador, "reparado")).error, "propia")

  // Un solo vecino ya no decide por todos.
  let r = (await votar(vecinos[0], "reparado")).reporte
  assert.deepEqual(
    { estado: r.estado, confirmada: r.reparacion_confirmada, a_favor: r.votos_reparado, mio: r.mi_voto },
    { estado: "reparado", confirmada: 0, a_favor: 1, mio: "reparado" }
  )
  assert.equal((await votar(vecinos[0], "roto")).error, "ya-voto")

  await votar(vecinos[1], "roto")
  r = (await votar(vecinos[2], "roto")).reporte
  assert.equal(r.estado, "reparado")
  assert.equal(r.votos_roto, 2)
  const abiertos = (await repo.votosAbiertos(vecinos[3])).get(id)
  assert.deepEqual({ ...abiertos }, { reporte_id: id, votos_reparado: 1, votos_roto: 2, mi_voto: null })

  // El tercer "sigue roto" devuelve el bache a la cola.
  r = (await votar(vecinos[3], "roto")).reporte
  assert.equal(r.estado, "pendiente")
  assert.equal((await repo.buscarPorId(id)).reparado_en, null)
  assert.equal((await votar(vecinos[0], "reparado")).error, "cerrada")
  assert.equal((await repo.votosAbiertos(vecinos[0])).size, 0)

  // Una reparación nueva abre una votación desde cero.
  await repo.marcarReparado(id, { usuario_id: trabajador })
  assert.equal((await repo.votosAbiertos(vecinos[0])).size, 0)
  for (const vecino of vecinos.slice(0, 2)) assert.equal((await votar(vecino, "reparado")).reporte.reparacion_confirmada, 0)
  r = (await votar(vecinos[2], "reparado")).reporte
  assert.equal(r.reparacion_confirmada, 1)
  assert.equal(r.estado, "reparado")
  assert.equal((await votar(vecinos[3], "roto")).error, "cerrada")

  // Votos simultáneos sobre una reparación nueva: se cuentan todos, de a uno.
  const otra = await repo.crear({
    usuario_id: vecinos[0], archivo_path: "y.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: -25, longitud: -57,
  })
  await repo.marcarReparado(otra.id, { usuario_id: trabajador })
  const simultaneos = await Promise.all(vecinos.slice(0, 3).map((v) => repo.votar(otra.id, v, "reparado")))
  assert.deepEqual(simultaneos.map((x) => x.reporte.votos_reparado).sort(), [1, 2, 3])
  assert.equal((await repo.buscarPorId(otra.id)).reparacion_confirmada, 1)
})
