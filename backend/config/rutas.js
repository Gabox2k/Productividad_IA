// Dónde guarda el backend sus datos. Por defecto, dentro de la carpeta del
// proyecto; en producción conviene que estén fuera de carpetas sincronizadas
// (OneDrive, Dropbox): la sincronización bloquea y copia los archivos mientras
// se escriben y puede corromper la base SQLite.
//
// Variables de backend/.env (rutas absolutas):
//   DATA_DIR     base de datos (app.db)
//   UPLOADS_DIR  fotos y videos de los reportes
//   TEMP_DIR     subidas en curso, mientras se analizan
//   BACKUP_DIR   respaldos diarios (opcional; sin ella no se respalda)
const os = require("os")
const path = require("path")

function ruta(variable, porDefecto) {
  const valor = process.env[variable]?.trim()
  return valor ? path.resolve(valor) : porDefecto
}

const BACKEND = path.resolve(__dirname, "..")

module.exports = {
  DATA_DIR: ruta("DATA_DIR", path.join(BACKEND, "data")),
  UPLOADS_DIR: ruta("UPLOADS_DIR", path.join(BACKEND, "uploads_baches")),
  // Fuera del proyecto por defecto: las subidas son archivos que se crean y
  // se borran enseguida, justo lo que peor lleva la sincronización.
  TEMP_DIR: ruta("TEMP_DIR", path.join(os.tmpdir(), "analizador-baches-subidas")),
  BACKUP_DIR: ruta("BACKUP_DIR", null),
}
