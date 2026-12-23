// Guarda las fotos y videos que suben los vecinos sin sus metadatos: las
// fotos del celular traen la ubicación GPS exacta de quien sacó la foto (que
// puede ser su casa), el modelo del teléfono y la fecha. Como los archivos se
// publican en el mapa, hay que borrar todo eso antes de guardarlos.
const crypto = require("crypto")
const fs = require("fs")
const path = require("path")
const { promisify } = require("util")
const { execFile: execFileCb } = require("child_process")
const sharp = require("sharp")
const ffmpegStatic = require("ffmpeg-static")

const execFile = promisify(execFileCb)

// sharp (libvips) deja abiertos los archivos que leyó para reusarlos; en
// Windows eso impide borrar el temporal de la subida o reemplazar el archivo.
sharp.cache(false)
const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic

// Suficiente para ver el bache con detalle en el mapa sin guardar fotos de
// 12 megapíxeles (que pesan varios MB y tardan en cargar con datos móviles).
const LADO_MAXIMO = 1920
const CALIDAD_JPEG = 82

function nombreNuevo(extension) {
  return `${crypto.randomUUID()}${extension}`
}

// Recodifica la imagen a JPEG: sharp no copia los metadatos (EXIF, GPS, XMP)
// salvo que se le pida. `rotate()` sin argumentos aplica antes la orientación
// del EXIF, así la foto no queda acostada al perderlo.
function imagenLimpia(entrada) {
  return sharp(entrada, { animated: false })
    .rotate()
    .resize({ width: LADO_MAXIMO, height: LADO_MAXIMO, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: CALIDAD_JPEG, mozjpeg: true })
}

// `entrada` puede ser una ruta o un Buffer. Devuelve el nombre del archivo
// guardado dentro de `directorio`.
async function guardarImagen(entrada, directorio) {
  fs.mkdirSync(directorio, { recursive: true })
  const nombre = nombreNuevo(".jpg")
  const destino = path.join(directorio, nombre)
  try {
    await imagenLimpia(entrada).toFile(destino)
  } catch (err) {
    fs.rmSync(destino, { force: true })
    throw err
  }
  return nombre
}

// Copia los streams de video y audio sin recodificar (es rápido y no pierde
// calidad) pero sin metadatos: ni los globales (ubicación, equipo, fecha) ni
// los de cada stream, ni capítulos ni pistas de datos.
function argumentosVideo(origen, destino) {
  const args = [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", origen,
    "-map", "0:v", "-map", "0:a?",
    "-map_metadata", "-1",
    "-map_metadata:s", "-1",
    "-map_chapters", "-1",
    "-c", "copy",
  ]
  if (/\.(mp4|mov)$/i.test(destino)) args.push("-movflags", "+faststart")
  args.push(destino)
  return args
}

async function guardarVideo(origen, directorio, extension) {
  fs.mkdirSync(directorio, { recursive: true })
  const nombre = nombreNuevo(extension.toLowerCase())
  const destino = path.join(directorio, nombre)
  try {
    await execFile(FFMPEG, argumentosVideo(origen, destino), { timeout: 180000 })
  } catch (err) {
    fs.rmSync(destino, { force: true })
    throw err
  }
  return nombre
}

module.exports = { guardarImagen, guardarVideo, imagenLimpia, argumentosVideo, FFMPEG }
