// Estado del servidor para el chequeo de salud. Solo informa si cada parte
// responde: nada de rutas, versiones ni datos internos.
const axios = require("axios")
const db = require("../db/database")
const { OLLAMA_BASE, MODEL_NAME } = require("./bacheService")
const reportesRepo = require("../db/reportesRepo")

const INICIO = Date.now()

async function iaDisponible() {
  try {
    const { data } = await axios.get(`${OLLAMA_BASE}/api/tags`, { timeout: 2000 })
    const modelos = (data?.models || []).map((m) => m.name.split(":")[0])
    return modelos.includes(MODEL_NAME.split(":")[0])
  } catch {
    return false
  }
}

async function estadoDeSalud() {
  let base = false
  let enCola = null
  try {
    base = (await db.uno("SELECT 1 AS ok")).ok === 1
    enCola = await reportesRepo.contarEnCola()
  } catch {
    base = false
  }
  return {
    // La IA no cuenta para "ok": sin ella el servidor sigue mostrando el mapa
    // y los reportes; solo no puede analizar fotos nuevas.
    ok: base,
    base,
    ia: await iaDisponible(),
    en_cola: enCola,
    activo_desde_segundos: Math.round((Date.now() - INICIO) / 1000),
  }
}

module.exports = { estadoDeSalud }
