// Hace un respaldo en el momento (el servidor ya hace uno por día si está
// definida BACKUP_DIR). Uso: node scripts/respaldar.js [carpeta-destino]
const path = require("path")
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true })
const rutas = require("../config/rutas")
const { respaldar } = require("../services/respaldo")
const { almacen } = require("../services/almacen")

const destino = process.argv[2] ? path.resolve(process.argv[2]) : rutas.BACKUP_DIR
if (!destino) {
  console.error("Indicá la carpeta de destino o definí BACKUP_DIR en backend/.env.")
  process.exit(1)
}

const db = require("../db/database")
respaldar({ db, destino, almacen: almacen() })
  .then(({ base, archivosNuevos }) => console.log(`Listo: ${base} y ${archivosNuevos} archivo(s) nuevo(s).`))
  .catch((err) => {
    console.error("No se pudo hacer el respaldo:", err.message)
    process.exitCode = 1
  })
  .finally(() => db.cerrar())
