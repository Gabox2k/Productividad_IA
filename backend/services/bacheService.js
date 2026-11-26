const axios = require("axios")
const { promisify } = require("util")
const { execFile: execFileCb } = require("child_process")
const fs = require("fs")
const os = require("os")
const path = require("path")
const sharp = require("sharp")
const ffmpegStatic = require("ffmpeg-static")

const execFile = promisify(execFileCb)
const OLLAMA_URL = "http://localhost:11434/api/chat"
const MODEL_NAME = "llava"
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

const PROMPT_DETECCION = `Inspect the image. Is there a clearly visible pothole in a road used by vehicles?
A pothole is a localized hole or cavity where road surface material is missing. It may contain water if broken road edges are visible.
An intact road, a flat crack, a stain, a shadow, a manhole cover or a puddle alone does not qualify.
Return {"pothole":true} only if the image clearly shows such a hole in the road. For an unrelated scene or unclear evidence, return {"pothole":false}.`

const FORMATO_DETECCION = {
  type: "object",
  properties: { pothole: { type: "boolean" } },
  required: ["pothole"],
}

const PROMPT_DESCRIPCION = `You are analyzing a road pothole image. Answer ONLY these 4 questions using exactly the options listed:

SIZE: tiny (fits in a palm) / small (shoe-sized) / medium (backpack-sized) / large (bigger than a backpack)
DEPTH: barely visible / shallow (looks less than 3cm) / moderate (3-8cm deep) / deep (over 8cm, like a bowl)
LOCATION: road edge or shoulder / side lane / center of traffic lane
DAMAGE: isolated small crack / crumbled edges / large broken surface area

Reply strictly in this format (no extra text):
SIZE: [answer]
DEPTH: [answer]
LOCATION: [answer]
DAMAGE: [answer]`

// El modelo (llava) sigue de forma confiable estas opciones fijas en inglés,
// pero no respeta de forma consistente pedidos de idioma en texto libre. Por
// eso las categorías se detectan en inglés y se traducen acá para que la
// respuesta mostrada al usuario esté siempre en español.
const OPCIONES_TAMANO = [
  { test: t => t.includes("large") || t.includes("bigger than a backpack"), puntos: 3, es: "Grande (más grande que una mochila)", corto: "grande" },
  { test: t => t.includes("medium") || t.includes("backpack-sized"), puntos: 2, es: "Mediano (tamaño de una mochila)", corto: "mediano" },
  { test: t => t.includes("small") || t.includes("shoe-sized"), puntos: 1, es: "Pequeño (tamaño de un zapato)", corto: "pequeño" },
  { test: t => t.includes("tiny") || t.includes("fits in a palm"), puntos: 0, es: "Diminuto (cabe en la palma de la mano)", corto: "diminuto" },
]

const OPCIONES_PROFUNDIDAD = [
  { test: t => t.includes("deep") || t.includes("like a bowl"), puntos: 3, es: "Profunda (más de 8 cm, como un tazón)", corto: "profunda" },
  { test: t => t.includes("moderate"), puntos: 2, es: "Moderada (3 a 8 cm)", corto: "moderada" },
  { test: t => t.includes("shallow"), puntos: 1, es: "Superficial (menos de 3 cm)", corto: "superficial" },
  { test: t => t.includes("barely visible"), puntos: 0, es: "Apenas visible", corto: "apenas visible" },
]

const OPCIONES_UBICACION = [
  { test: t => t.includes("center of traffic"), puntos: 3, es: "Centro del carril de tránsito", corto: "el centro del carril de tránsito" },
  { test: t => t.includes("side lane"), puntos: 2, es: "Carril lateral", corto: "el carril lateral" },
  { test: t => t.includes("edge") || t.includes("shoulder"), puntos: 1, es: "Borde de la vía o banquina", corto: "el borde de la vía" },
]

const OPCIONES_DANIO = [
  { test: t => t.includes("large broken"), puntos: 2, corto: "una superficie grande fracturada" },
  { test: t => t.includes("crumbled"), puntos: 1, corto: "bordes desmoronados" },
  { test: t => t.includes("isolated small crack"), puntos: 0, corto: "una grieta pequeña aislada" },
]

function clasificar(texto, opciones) {
  return opciones.find(op => op.test(texto)) || null
}

function calcularPeligro(respuestaIA) {
  const t = respuestaIA.toLowerCase()

  const tamano = clasificar(t, OPCIONES_TAMANO)
  const profundidad = clasificar(t, OPCIONES_PROFUNDIDAD)
  const ubicacion = clasificar(t, OPCIONES_UBICACION)
  const danio = clasificar(t, OPCIONES_DANIO)

  const puntos = (tamano?.puntos || 0) + (profundidad?.puntos || 0) + (ubicacion?.puntos || 0) + (danio?.puntos || 0)

  // Normalizar a escala 1-10 (máximo posible = 11)
  const nivel = Math.max(1, Math.min(10, Math.round((puntos / 11) * 10)))

  let categoria
  if (nivel <= 3) categoria = "BAJO"
  else if (nivel <= 5) categoria = "MEDIO"
  else if (nivel <= 7) categoria = "ALTO"
  else categoria = "CRÍTICO"

  return { nivel_peligro: nivel, categoria, tamano, profundidad, ubicacion, danio }
}

function construirDescripcion({ tamano, profundidad, ubicacion, danio }) {
  let descripcion = `Bache de tamaño ${tamano ? tamano.corto : "no determinado"}, con profundidad ${profundidad ? profundidad.corto : "no determinada"}, ubicado en ${ubicacion ? ubicacion.corto : "una posición no determinada de la vía"}.`
  if (danio) descripcion += ` Se observa ${danio.corto}.`
  return descripcion
}

function mapearRiesgo(nivel) {
  if (nivel <= 3) return "Riesgo mínimo. Puede causar incomodidad al manejar."
  if (nivel <= 5) return "Riesgo moderado. Puede dañar neumáticos o suspensión en vehículos pequeños."
  if (nivel <= 7) return "Riesgo alto. Puede causar daños graves a vehículos y peligro para motos y ciclistas."
  return "Riesgo crítico. Peligro inminente de accidente grave, especialmente para motos."
}

function mapearRecomendacion(nivel) {
  if (nivel <= 3) return "Mantenimiento preventivo. Puede repararse en el próximo plan de obra vial."
  if (nivel <= 5) return "Reparación en los próximos 30 días. Señalizar el área mientras tanto."
  if (nivel <= 7) return "Reparación urgente en menos de 7 días. Señalizar de inmediato."
  return "Reparación inmediata. Señalizar y cerrar el carril hasta reparar."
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
  let esBache
  try {
    esBache = JSON.parse(deteccion)?.pothole
  } catch {
    // La respuesta inválida se maneja igual que un resultado sin booleano.
  }
  if (typeof esBache !== "boolean") throw new Error("No se pudo verificar la imagen. Intentá de nuevo.")
  if (!esBache) return null

  const texto = await consultarVision(imagenBase64, PROMPT_DESCRIPCION)
  const { nivel_peligro, categoria, tamano, profundidad, ubicacion, danio } = calcularPeligro(texto)
  if (!tamano && !profundidad && !ubicacion && !danio) {
    throw new Error("No se pudo interpretar el análisis del bache. Intentá de nuevo.")
  }

  return {
    nivel_peligro,
    categoria,
    dimension_estimada: tamano?.es || null,
    profundidad_estimada: profundidad?.es || null,
    ubicacion_en_via: ubicacion?.es || null,
    descripcion: construirDescripcion({ tamano, profundidad, ubicacion, danio }),
    riesgos: mapearRiesgo(nivel_peligro),
    recomendacion: mapearRecomendacion(nivel_peligro),
  }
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

module.exports = { analizarBache }
