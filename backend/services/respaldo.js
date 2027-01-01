// Respaldo de la base y de las fotos en BACKUP_DIR (por ejemplo, una carpeta de
// OneDrive). Ahí sí conviene la sincronización: lo que se copia son archivos
// terminados, que nadie vuelve a escribir.
//
// La base se guarda como un JSON con todas las filas (app-<fecha>.json). Se
// restaura con: node scripts/restaurar.js <archivo.json> --fotos <carpeta>
const fs = require("fs")
const path = require("path")
const rutas = require("../config/rutas")
const { TABLAS } = require("../db/importar")

const UN_DIA = 24 * 60 * 60 * 1000
const COPIAS_A_CONSERVAR = 14
// Una foto borrada del servidor (por ejemplo, rechazada por la IA) sigue en el
// respaldo este tiempo, por si hay que recuperarla, y después se borra.
const DIAS_FOTOS_BORRADAS = 14
const REGISTRO_BORRADAS = ".borradas.json"
const FORMATO = "analizador-baches"

function marcaDeTiempo(fecha = new Date()) {
  return fecha.toISOString().replace(/[:.]/g, "-").slice(0, 19)
}

// Todas las tablas leídas en una misma transacción de solo lectura: la copia
// es consistente aunque el servidor siga escribiendo mientras tanto.
async function exportarBase(db) {
  const tablas = {}
  await db.transaccion(async (tx) => {
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    for (const { nombre, orden } of TABLAS) {
      tablas[nombre] = await tx.todos(`SELECT * FROM ${nombre} ORDER BY ${orden}`)
    }
  })
  return { formato: FORMATO, version: 1, creado_en: new Date().toISOString(), tablas }
}

async function respaldar({ db, destino, almacen, conservar = COPIAS_A_CONSERVAR, diasFotosBorradas = DIAS_FOTOS_BORRADAS, ahora = Date.now() }) {
  const carpetaBases = path.join(destino, "base")
  const carpetaArchivos = path.join(destino, "archivos")
  fs.mkdirSync(carpetaBases, { recursive: true })
  fs.mkdirSync(carpetaArchivos, { recursive: true })

  // Se escribe con otro nombre y se renombra al final: una copia cortada a
  // mitad nunca queda con el nombre de una buena.
  const base = path.join(carpetaBases, `app-${marcaDeTiempo()}.json`)
  fs.writeFileSync(`${base}.tmp`, JSON.stringify(await exportarBase(db)))
  fs.renameSync(`${base}.tmp`, base)

  // Se conservan las últimas copias de la base; las más viejas se borran.
  // (Las app-*.db de cuando la base era SQLite no se tocan.)
  const copias = fs.readdirSync(carpetaBases).filter((n) => /^app-.*\.json$/.test(n)).sort()
  for (const vieja of copias.slice(0, Math.max(0, copias.length - conservar))) {
    fs.rmSync(path.join(carpetaBases, vieja), { force: true })
  }

  // Las fotos no cambian una vez guardadas (cada una tiene un nombre único):
  // alcanza con copiar las que todavía no están en el respaldo.
  let archivosNuevos = 0
  const enServidor = new Set()
  for await (const { nombre, tamano } of almacen.listar()) {
    enServidor.add(nombre)
    const copia = path.join(carpetaArchivos, nombre)
    if (fs.existsSync(copia) && fs.statSync(copia).size === tamano) continue
    await almacen.copiarA(nombre, copia)
    archivosNuevos++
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
  const { almacen } = require("./almacen")
  const ciclo = async () => {
    try {
      const { base, archivosNuevos, archivosBorrados } = await respaldar({ db, destino: rutas.BACKUP_DIR, almacen: almacen() })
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

module.exports = { respaldar, exportarBase, iniciarRespaldos, DIAS_FOTOS_BORRADAS, FORMATO }
