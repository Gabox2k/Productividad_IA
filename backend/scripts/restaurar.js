// Restaura un respaldo (BACKUP_DIR/base/app-<fecha>.json) en una base
// PostgreSQL vacía y vuelve a subir sus fotos al almacén (R2 o UPLOADS_DIR).
//
// Uso (desde la carpeta backend):
//   node scripts/restaurar.js <archivo.json> --probar   revisa todo y no escribe nada
//   node scripts/restaurar.js <archivo.json>            restaura
// Opción: --fotos <carpeta>  por defecto, la carpeta "archivos" del mismo respaldo.
const fs = require("fs")
const path = require("path")
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true })

function opcion(nombre) {
  const i = process.argv.indexOf(nombre)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function restaurar({ archivo, fotos, probar, registrar = console }) {
  const db = require("../db/database")
  const { almacen } = require("../services/almacen")
  const { importarTablas, archivosUsados, copiarFotos } = require("../db/importar")
  const { FORMATO } = require("../services/respaldo")
  try {
    const respaldo = JSON.parse(fs.readFileSync(archivo, "utf8"))
    if (respaldo?.formato !== FORMATO || !respaldo.tablas) throw new Error(`${archivo} no es un respaldo de esta app.`)
    const { tablas } = respaldo
    const nombres = archivosUsados(tablas)
    registrar.log(`Respaldo del ${respaldo.creado_en}: ${tablas.usuarios?.length ?? 0} usuario(s), ${tablas.reportes_baches?.length ?? 0} reporte(s)`)
    registrar.log(`Destino: ${db.descripcion} · fotos en ${almacen().descripcion}`)

    if (probar) {
      await importarTablas(db, tablas, { soloProbar: true })
      registrar.log("Prueba correcta: el respaldo entra en la base. No se escribió nada.")
      return 0
    }
    const copia = await copiarFotos(almacen(), fotos, nombres, { registrar: { log() {} } })
    registrar.log(`Fotos: ${copia.subidos} subida(s), ${copia.yaEstaban} ya estaban, ${copia.faltantes.length} faltante(s)`)
    if (copia.faltantes.length) registrar.warn(`Faltan en ${fotos}: ${copia.faltantes.join(", ")}`)
    const cuentas = await importarTablas(db, tablas)
    registrar.log(`Listo: ${cuentas.usuarios} usuario(s), ${cuentas.reportes_baches} reporte(s) y ${cuentas.votos_reparacion} voto(s) restaurados.`)
    return 0
  } finally {
    await db.cerrar()
  }
}

if (require.main === module) {
  const archivo = process.argv[2] && !process.argv[2].startsWith("--") ? path.resolve(process.argv[2]) : null
  if (!archivo) {
    console.error("Uso: node scripts/restaurar.js <archivo.json> [--fotos <carpeta>] [--probar]")
    process.exit(1)
  }
  restaurar({
    archivo,
    fotos: path.resolve(opcion("--fotos") ?? path.join(path.dirname(archivo), "..", "archivos")),
    probar: process.argv.includes("--probar"),
  })
    .then((codigo) => { process.exitCode = codigo })
    .catch((err) => {
      console.error(`No se pudo restaurar: ${err.message}`)
      process.exitCode = 1
    })
}

module.exports = { restaurar }
