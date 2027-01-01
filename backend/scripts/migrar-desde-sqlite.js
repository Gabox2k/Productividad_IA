// Pasa los datos de la base SQLite anterior (app.db) a PostgreSQL y sube sus
// fotos al almacén configurado (R2, o la carpeta UPLOADS_DIR si no hay R2).
// La base SQLite no se modifica.
//
// Uso (desde la carpeta backend):
//   node scripts/migrar-desde-sqlite.js --probar     revisa todo y no escribe nada
//   node scripts/migrar-desde-sqlite.js              migra
// Opciones:
//   --base <ruta a app.db>    por defecto, DATA_DIR/app.db
//   --fotos <carpeta>         por defecto, UPLOADS_DIR
//
// La base PostgreSQL tiene que estar vacía. Si algo falla a mitad, no queda
// nada escrito en ella; las fotos que ya se subieron no se suben de nuevo.
const fs = require("fs")
const path = require("path")
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true })

function opcion(nombre) {
  const i = process.argv.indexOf(nombre)
  return i >= 0 ? process.argv[i + 1] : undefined
}

// Lee las tablas de la base SQLite con el SQLite que trae Node (sin compilar nada).
function leerSqlite(archivo) {
  const { DatabaseSync } = require("node:sqlite")
  const sqlite = new DatabaseSync(archivo, { readOnly: true })
  try {
    const existentes = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name))
    const tablas = {}
    for (const nombre of ["usuarios", "reportes_baches", "votos_reparacion"]) {
      tablas[nombre] = existentes.has(nombre) ? sqlite.prepare(`SELECT * FROM ${nombre}`).all().map((f) => ({ ...f })) : []
    }
    return tablas
  } finally {
    sqlite.close()
  }
}

async function migrar({ base, fotos, probar, registrar = console }) {
  const db = require("../db/database")
  const { almacen } = require("../services/almacen")
  const { importarTablas, archivosUsados, copiarFotos } = require("../db/importar")
  try {
    if (!fs.existsSync(base)) throw new Error(`No existe la base SQLite ${base}. Indicá otra con --base.`)
    const tablas = leerSqlite(base)
    const nombres = archivosUsados(tablas)
    registrar.log(`Base SQLite: ${base}`)
    registrar.log(`  ${tablas.usuarios.length} usuario(s), ${tablas.reportes_baches.length} reporte(s), ${tablas.votos_reparacion.length} voto(s)`)
    registrar.log(`Fotos: ${fotos} (${nombres.length} usadas por los reportes)`)
    registrar.log(`Destino: ${db.descripcion} · fotos en ${almacen().descripcion}`)

    const faltantes = nombres.filter((n) => !fs.existsSync(path.join(fotos, n)))
    if (faltantes.length) {
      registrar.warn(`Atención: ${faltantes.length} foto(s) no están en ${fotos}: ${faltantes.join(", ")}`)
    }

    if (probar) {
      await importarTablas(db, tablas, { soloProbar: true })
      registrar.log("Prueba correcta: los datos entran en PostgreSQL. No se escribió nada. Corré de nuevo sin --probar para migrar.")
      return 0
    }

    // Primero las fotos: si se corta a mitad, se puede repetir sin problema
    // (las ya subidas se saltean) y la base sigue vacía.
    registrar.log("Subiendo fotos…")
    const copia = await copiarFotos(almacen(), fotos, nombres, { registrar: { log() {} } })
    registrar.log(`  ${copia.subidos} subida(s), ${copia.yaEstaban} ya estaban, ${copia.faltantes.length} faltante(s)`)

    registrar.log("Copiando la base…")
    const cuentas = await importarTablas(db, tablas)
    registrar.log(`Listo: ${cuentas.usuarios} usuario(s), ${cuentas.reportes_baches} reporte(s) y ${cuentas.votos_reparacion} voto(s) en PostgreSQL.`)
    return 0
  } finally {
    await db.cerrar()
  }
}

if (require.main === module) {
  const rutas = require("../config/rutas")
  migrar({
    base: path.resolve(opcion("--base") ?? path.join(rutas.DATA_DIR, "app.db")),
    fotos: path.resolve(opcion("--fotos") ?? rutas.UPLOADS_DIR),
    probar: process.argv.includes("--probar"),
  })
    .then((codigo) => { process.exitCode = codigo })
    .catch((err) => {
      console.error(`No se pudo migrar: ${err.message}`)
      process.exitCode = 1
    })
}

module.exports = { migrar, leerSqlite }
