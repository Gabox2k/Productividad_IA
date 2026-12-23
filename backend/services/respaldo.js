// Respaldo de la base y de las fotos en BACKUP_DIR (por ejemplo, una carpeta de
// OneDrive). Ahí sí conviene la sincronización: lo que se copia son archivos
// terminados, que nadie vuelve a escribir.
const fs = require("fs")
const path = require("path")
const Database = require("better-sqlite3")
const rutas = require("../config/rutas")

const UN_DIA = 24 * 60 * 60 * 1000
const COPIAS_A_CONSERVAR = 14

function marcaDeTiempo(fecha = new Date()) {
  return fecha.toISOString().replace(/[:.]/g, "-").slice(0, 19)
}

// `db.backup` copia la base de forma consistente aunque el servidor la esté
// usando (copiar el archivo a mano podría dejar una copia a medio escribir).
async function respaldar({ db, destino, uploads, conservar = COPIAS_A_CONSERVAR }) {
  const carpetaBases = path.join(destino, "base")
  const carpetaArchivos = path.join(destino, "archivos")
  fs.mkdirSync(carpetaBases, { recursive: true })
  fs.mkdirSync(carpetaArchivos, { recursive: true })

  const base = path.join(carpetaBases, `app-${marcaDeTiempo()}.db`)
  await db.backup(base)
  // La copia hereda el modo WAL de la base; se pasa al modo clásico para que
  // sea un único archivo que se pueda abrir o copiar sin sus auxiliares.
  const copia = new Database(base)
  copia.pragma("journal_mode = DELETE")
  copia.close()

  // Se conservan las últimas copias de la base; las más viejas se borran.
  const copias = fs.readdirSync(carpetaBases).filter((n) => /^app-.*\.db$/.test(n)).sort()
  for (const vieja of copias.slice(0, Math.max(0, copias.length - conservar))) {
    for (const sufijo of ["", "-wal", "-shm", "-journal"]) {
      fs.rmSync(path.join(carpetaBases, vieja + sufijo), { force: true })
    }
  }

  // Las fotos no cambian una vez guardadas (cada una tiene un nombre único):
  // alcanza con copiar las que todavía no están en el respaldo.
  let archivosNuevos = 0
  if (fs.existsSync(uploads)) {
    for (const nombre of fs.readdirSync(uploads)) {
      const origen = path.join(uploads, nombre)
      const copia = path.join(carpetaArchivos, nombre)
      if (nombre.startsWith(".") || !fs.statSync(origen).isFile()) continue
      if (fs.existsSync(copia) && fs.statSync(copia).size === fs.statSync(origen).size) continue
      fs.copyFileSync(origen, copia)
      archivosNuevos++
    }
  }
  return { base, archivosNuevos }
}

function iniciarRespaldos(intervaloMs = UN_DIA) {
  if (!rutas.BACKUP_DIR) {
    console.log("Respaldos automáticos desactivados: definí BACKUP_DIR en backend/.env para activarlos.")
    return null
  }
  const db = require("../db/database")
  const ciclo = async () => {
    try {
      const { base, archivosNuevos } = await respaldar({ db, destino: rutas.BACKUP_DIR, uploads: rutas.UPLOADS_DIR })
      console.log(`Respaldo hecho: ${path.basename(base)} y ${archivosNuevos} archivo(s) nuevo(s) en ${rutas.BACKUP_DIR}`)
    } catch (err) {
      console.error("No se pudo hacer el respaldo:", err.message)
    }
  }
  ciclo()
  const temporizador = setInterval(ciclo, intervaloMs)
  temporizador.unref()
  return temporizador
}

module.exports = { respaldar, iniciarRespaldos }
