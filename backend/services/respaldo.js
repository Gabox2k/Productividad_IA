// Respaldo de la base y de las fotos en BACKUP_DIR (por ejemplo, una carpeta de
// OneDrive). Ahí sí conviene la sincronización: lo que se copia son archivos
// terminados, que nadie vuelve a escribir.
const fs = require("fs")
const path = require("path")
const Database = require("better-sqlite3")
const rutas = require("../config/rutas")

const UN_DIA = 24 * 60 * 60 * 1000
const COPIAS_A_CONSERVAR = 14
// Una foto borrada del servidor (por ejemplo, rechazada por la IA) sigue en el
// respaldo este tiempo, por si hay que recuperarla, y después se borra.
const DIAS_FOTOS_BORRADAS = 14
const REGISTRO_BORRADAS = ".borradas.json"

function marcaDeTiempo(fecha = new Date()) {
  return fecha.toISOString().replace(/[:.]/g, "-").slice(0, 19)
}

// `db.backup` copia la base de forma consistente aunque el servidor la esté
// usando (copiar el archivo a mano podría dejar una copia a medio escribir).
async function respaldar({ db, destino, uploads, conservar = COPIAS_A_CONSERVAR, diasFotosBorradas = DIAS_FOTOS_BORRADAS, ahora = Date.now() }) {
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
  const enServidor = new Set()
  if (fs.existsSync(uploads)) {
    for (const nombre of fs.readdirSync(uploads)) {
      const origen = path.join(uploads, nombre)
      const copia = path.join(carpetaArchivos, nombre)
      if (nombre.startsWith(".") || !fs.statSync(origen).isFile()) continue
      enServidor.add(nombre)
      if (fs.existsSync(copia) && fs.statSync(copia).size === fs.statSync(origen).size) continue
      fs.copyFileSync(origen, copia)
      archivosNuevos++
    }
  }
  const archivosBorrados = podarFotosBorradas(carpetaArchivos, enServidor, diasFotosBorradas * UN_DIA, ahora)
  return { base, archivosNuevos, archivosBorrados }
}

// Anota desde cuándo falta cada foto en el servidor y borra del respaldo las
// que faltan hace más del plazo. Si una foto vuelve, se olvida la anotación.
function podarFotosBorradas(carpeta, enServidor, plazoMs, ahora) {
  const registro = path.join(carpeta, REGISTRO_BORRADAS)
  let faltantes = {}
  try {
    faltantes = JSON.parse(fs.readFileSync(registro, "utf8"))
  } catch {
    faltantes = {}
  }
  const actualizado = {}
  let borrados = 0
  for (const nombre of fs.readdirSync(carpeta)) {
    if (nombre.startsWith(".") || enServidor.has(nombre)) continue
    const desde = Number(faltantes[nombre]) || ahora
    if (ahora - desde >= plazoMs) {
      fs.rmSync(path.join(carpeta, nombre), { force: true })
      borrados++
    } else {
      actualizado[nombre] = desde
    }
  }
  fs.writeFileSync(registro, JSON.stringify(actualizado))
  return borrados
}

function iniciarRespaldos(intervaloMs = UN_DIA) {
  if (!rutas.BACKUP_DIR) {
    console.log("Respaldos automáticos desactivados: definí BACKUP_DIR en backend/.env para activarlos.")
    return null
  }
  const db = require("../db/database")
  const ciclo = async () => {
    try {
      const { base, archivosNuevos, archivosBorrados } = await respaldar({ db, destino: rutas.BACKUP_DIR, uploads: rutas.UPLOADS_DIR })
      const borrados = archivosBorrados ? `, ${archivosBorrados} borrado(s)` : ""
      console.log(`Respaldo hecho: ${path.basename(base)} y ${archivosNuevos} archivo(s) nuevo(s)${borrados} en ${rutas.BACKUP_DIR}`)
    } catch (err) {
      console.error("No se pudo hacer el respaldo:", err.message)
    }
  }
  ciclo()
  const temporizador = setInterval(ciclo, intervaloMs)
  temporizador.unref()
  return temporizador
}

module.exports = { respaldar, iniciarRespaldos, DIAS_FOTOS_BORRADAS }
