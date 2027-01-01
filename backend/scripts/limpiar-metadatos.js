// Borra los metadatos (ubicación GPS, modelo del teléfono, fecha) de las fotos
// y videos que ya estaban guardados antes de que el servidor los limpiara al
// recibirlos. Cada archivo conserva su nombre, así la base no cambia.
// Trabaja sobre la carpeta UPLOADS_DIR: correlo antes de migrar las fotos a R2
// (lo que se guarda en R2 ya pasó por la limpieza).
// Uso: node scripts/limpiar-metadatos.js          (muestra qué haría)
//      node scripts/limpiar-metadatos.js --aplicar (los reescribe)

const fs = require("fs")
const os = require("os")
const path = require("path")
const { promisify } = require("util")
const { execFile: execFileCb } = require("child_process")
const sharp = require("sharp")
const { argumentosVideo, FFMPEG } = require("../services/archivosService")

const execFile = promisify(execFileCb)
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true })
const { UPLOADS_DIR } = require("../config/rutas")
const IMAGENES = /\.(jpe?g|png|webp|gif)$/i
const VIDEOS = /\.(mp4|mov|mkv|webm|avi|flv|wmv)$/i
const aplicar = process.argv.includes("--aplicar")

// sharp (libvips) deja abiertos los archivos que leyó para reusarlos, y en
// Windows un archivo abierto no se puede sobrescribir. Por eso se trabaja
// siempre con el contenido en memoria.
sharp.cache(false)

async function tieneMetadatos(archivo) {
  const m = await sharp(fs.readFileSync(archivo)).metadata()
  return Boolean(m.exif || m.xmp || m.iptc)
}

function imagenLimpia(archivo) {
  const formato = path.extname(archivo).slice(1).toLowerCase().replace("jpg", "jpeg")
  const contenido = fs.readFileSync(archivo)
  return sharp(contenido, { animated: formato === "gif" || formato === "webp" }).rotate().toFormat(formato).toBuffer()
}

// El temporal del video va fuera de la carpeta del proyecto: OneDrive bloquea
// los archivos nuevos apenas se crean para sincronizarlos.
async function videoLimpio(archivo) {
  const directorio = fs.mkdtempSync(path.join(os.tmpdir(), "limpiar-video-"))
  try {
    const temporal = path.join(directorio, `limpio${path.extname(archivo)}`)
    await execFile(FFMPEG, argumentosVideo(archivo, temporal), { timeout: 180000 })
    return fs.readFileSync(temporal)
  } finally {
    fs.rmSync(directorio, { recursive: true, force: true })
  }
}

// Se escribe sobre el mismo archivo (sin crear otro al lado) y, si la
// escritura falla a mitad, se restaura el contenido original.
function reemplazar(archivo, contenido) {
  const original = fs.readFileSync(archivo)
  try {
    fs.writeFileSync(archivo, contenido)
  } catch (err) {
    fs.writeFileSync(archivo, original)
    throw err
  }
}

async function main() {
  if (!fs.existsSync(UPLOADS_DIR)) {
    console.log(`No existe ${UPLOADS_DIR}: nada que limpiar.`)
    return
  }
  let limpiados = 0
  let fallidos = 0
  for (const nombre of fs.readdirSync(UPLOADS_DIR)) {
    const archivo = path.join(UPLOADS_DIR, nombre)
    const esImagen = IMAGENES.test(nombre)
    if (!esImagen && !VIDEOS.test(nombre)) continue
    try {
      if (esImagen && !(await tieneMetadatos(archivo))) continue
      if (!aplicar) {
        console.log(`Se limpiaría: ${nombre}`)
        limpiados++
        continue
      }
      reemplazar(archivo, esImagen ? await imagenLimpia(archivo) : await videoLimpio(archivo))
      limpiados++
    } catch (err) {
      fallidos++
      console.error(`No se pudo limpiar ${nombre}: ${err.message}`)
    }
  }
  console.log(aplicar
    ? `Listo: ${limpiados} archivo(s) limpiados, ${fallidos} con error.`
    : `${limpiados} archivo(s) para limpiar. Corré de nuevo con --aplicar para hacerlo.`)
}

main()
