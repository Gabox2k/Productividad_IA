const axios = require("axios")
const { promisify } = require("util")
const { execFile: execFileCb } = require("child_process")
const fs = require("fs")
const os = require("os")
const path = require("path")
const sharp = require("sharp")
const ffmpegStatic = require("ffmpeg-static")
const { PROMPT_DETECCION, FORMATO_DETECCION, FORMATO_DESCRIPCION, PROMPT_DESCRIPCION, leerRespuesta, describirBache } = require("./criteriosBache.cjs")

const execFile = promisify(execFileCb)
// Ollama puede correr en otra máquina (por ejemplo, una PC con placa de video).
const OLLAMA_BASE = (process.env.OLLAMA_URL?.trim() || "http://localhost:11434").replace(/\/+$/, "")
const OLLAMA_URL = `${OLLAMA_BASE}/api/chat`
const MODEL_NAME = process.env.OLLAMA_MODEL?.trim() || "llava"
// ffmpeg-static bundla un binario portable (no depende de que esté instalado
// ni en el PATH de la máquina). FFMPEG_PATH permite pisarlo si hace falta.
const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic

async function imageToBase64(filePath) {
  // Ollama/llava no soporta todos los formatos de imagen (ej. WEBP), por lo
  // que se recodifica siempre a PNG antes de enviarla.
  const buffer = await sharp(filePath).png().toBuffer()
  return buffer.toString("base64")
}

async function extraerFramesBache(videoPath, directorio) {
  const outputPattern = path.join(directorio, "frame_%03d.jpg")
  const ffmpegArgs = [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", videoPath,
    "-vf", "fps=1/3,scale=640:-1",
    "-q:v", "3",
    outputPattern
  ]

  await execFile(FFMPEG, ffmpegArgs, { timeout: 180000 })

  return fs.readdirSync(directorio)
    .filter(f => /\.(jpe?g|png)$/i.test(f))
    .sort()
    .map(f => path.join(directorio, f))
}

async function consultarVision(imagenBase64, prompt, format) {
  const respuesta = await axios.post(
    OLLAMA_URL,
    {
      model: MODEL_NAME,
      messages: [{ role: "user", content: prompt, images: [imagenBase64] }],
      format,
      options: { temperature: 0 },
      stream: false,
    },
    { timeout: 300000 }
  )

  return respuesta.data?.message?.content || ""
}

async function analizarImagenBache(imagePath) {
  const imagenBase64 = await imageToBase64(imagePath)
  const deteccion = await consultarVision(imagenBase64, PROMPT_DETECCION, FORMATO_DETECCION)
  const { pothole } = leerRespuesta(deteccion, FORMATO_DETECCION, "No se pudo verificar la imagen. Intentá de nuevo.")
  if (!pothole) return null

  const texto = await consultarVision(imagenBase64, PROMPT_DESCRIPCION, FORMATO_DESCRIPCION)
  const atributos = leerRespuesta(texto, FORMATO_DESCRIPCION, "No se pudo interpretar el análisis del bache. Intentá de nuevo.")
  return describirBache(atributos)
}

async function analizarVideoBache(videoPath) {
  const directorio = await fs.promises.mkdtemp(path.join(os.tmpdir(), "frames-bache-"))
  try {
    const frames = await extraerFramesBache(videoPath, directorio)
    if (!frames.length) throw new Error("No se pudieron extraer frames del video")

    const indices = new Set([0, Math.floor(frames.length / 2), frames.length - 1])
    let masPeligroso = null
    for (const indice of indices) {
      const analisis = await analizarImagenBache(frames[indice])
      if (analisis && (!masPeligroso || analisis.nivel_peligro > masPeligroso.nivel_peligro)) {
        masPeligroso = analisis
      }
    }
    return masPeligroso && { ...masPeligroso, total_frames_analizados: indices.size }
  } finally {
    await fs.promises.rm(directorio, { recursive: true, force: true })
  }
}

async function analizarBache(archivo, esVideo) {
  try {
    if (esVideo) {
      return await analizarVideoBache(archivo)
    }
    return await analizarImagenBache(archivo)
  } catch (error) {
    console.error("Error en analizarBache:", error)
    throw error
  }
}

module.exports = { analizarBache, OLLAMA_BASE, MODEL_NAME }
