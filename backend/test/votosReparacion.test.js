const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

test("una reparación se decide con los votos de varios vecinos distintos", (t) => {
  delete process.env.VOTOS_CONFIRMACION
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-votos-"))
  let db
  t.after(() => {
    if (db?.open) db.close()
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of ["config/rutas.js", "db/database.js", "db/reportesRepo.js"]) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  db = require(path.join(copia, "db/database.js"))
  const repo = require(path.join(copia, "db/reportesRepo.js"))
  assert.equal(repo.VOTOS_NECESARIOS, 3)

  const crearUsuario = db.prepare("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, 'x', ?)")
  const trabajador = Number(crearUsuario.run("T", "t@example.test", "trabajador").lastInsertRowid)
  const vecinos = [1, 2, 3, 4].map((n) => Number(crearUsuario.run(`V${n}`, `v${n}@example.test`, "usuario").lastInsertRowid))
  const { id } = repo.crear({
    usuario_id: vecinos[0], archivo_path: "x.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: -25, longitud: -57,
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
  })
  const votar = (usuario, voto) => repo.votar(id, usuario, voto)

  // Sin reparación no hay nada que votar.
  assert.equal(votar(vecinos[0], "reparado").error, "cerrada")
  repo.marcarReparado(id, { usuario_id: trabajador })

  // Quien reparó no puede confirmar su propio trabajo.
  assert.equal(votar(trabajador, "reparado").error, "propia")

  // Un solo vecino ya no decide por todos.
  let r = votar(vecinos[0], "reparado").reporte
  assert.deepEqual(
    { estado: r.estado, confirmada: r.reparacion_confirmada, a_favor: r.votos_reparado, mio: r.mi_voto },
    { estado: "reparado", confirmada: 0, a_favor: 1, mio: "reparado" }
  )
  assert.equal(votar(vecinos[0], "roto").error, "ya-voto")

  votar(vecinos[1], "roto")
  r = votar(vecinos[2], "roto").reporte
  assert.equal(r.estado, "reparado")
  assert.equal(r.votos_roto, 2)
  const abiertos = repo.votosAbiertos(vecinos[3]).get(id)
  assert.deepEqual({ ...abiertos }, { reporte_id: id, votos_reparado: 1, votos_roto: 2, mi_voto: null })

  // El tercer "sigue roto" devuelve el bache a la cola.
  r = votar(vecinos[3], "roto").reporte
  assert.equal(r.estado, "pendiente")
  assert.equal(repo.buscarPorId(id).reparado_en, null)
  assert.equal(votar(vecinos[0], "reparado").error, "cerrada")
  assert.equal(repo.votosAbiertos(vecinos[0]).size, 0)

  // Una reparación nueva abre una votación desde cero.
  repo.marcarReparado(id, { usuario_id: trabajador })
  assert.equal(repo.votosAbiertos(vecinos[0]).size, 0)
  for (const vecino of vecinos.slice(0, 2)) assert.equal(votar(vecino, "reparado").reporte.reparacion_confirmada, 0)
  r = votar(vecinos[2], "reparado").reporte
  assert.equal(r.reparacion_confirmada, 1)
  assert.equal(r.estado, "reparado")
  assert.equal(votar(vecinos[3], "roto").error, "cerrada")
})
