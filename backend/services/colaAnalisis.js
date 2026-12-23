// Cola de análisis con IA. El vecino no espera a la IA: el reporte se guarda
// al instante y acá se analiza después, de a uno y por orden de llegada (Ollama
// atiende un pedido por vez; varios a la vez solo lo hacen más lento).
const fs = require("fs")
const path = require("path")

const ERRORES_DE_CONEXION = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ECONNABORTED", "ENOTFOUND", "EAI_AGAIN"])
const MAXIMO_INTENTOS = 3

// Si la IA no responde (Ollama apagado, sin red, modelo no instalado) no es
// culpa del reporte: se espera y se reintenta sin gastarle intentos.
function iaNoDisponible(err) {
  return Boolean(err?.isAxiosError || ERRORES_DE_CONEXION.has(err?.code))
}

function crearCola({
  analizar,
  repo,
  uploads,
  registrar = console,
  esperaSinIaMs = 30000,
  revisionMs = 30000,
} = {}) {
  let activa = false
  let trabajando = false
  let pausadaHasta = 0
  let temporizador = null

  async function analizarUno(reporte) {
    repo.marcarAnalizando(reporte.id)
    const archivo = path.join(uploads, reporte.archivo_path)
    try {
      const analisis = await analizar(archivo, reporte.archivo_tipo === "video")
      if (analisis === null) {
        repo.rechazarAnalisis(reporte.id)
        // No era un bache: la foto no se publica, así que tampoco se guarda.
        fs.rmSync(archivo, { force: true })
        registrar.log(`Reporte ${reporte.id}: la IA no detectó un bache.`)
      } else {
        repo.guardarAnalisis(reporte.id, analisis)
        registrar.log(`Reporte ${reporte.id}: analizado (${analisis.categoria}, nivel ${analisis.nivel_peligro}).`)
      }
      return true
    } catch (err) {
      if (iaNoDisponible(err)) {
        repo.devolverACola(reporte.id, { contarIntento: false })
        pausadaHasta = Date.now() + esperaSinIaMs
        registrar.warn(`La IA no responde (${err.code || err.message}). Se reintenta en ${Math.round(esperaSinIaMs / 1000)} s.`)
        return false
      }
      const estado = repo.devolverACola(reporte.id, { contarIntento: true, maximo: MAXIMO_INTENTOS })
      registrar.error(`Reporte ${reporte.id}: no se pudo analizar (${err.message}).${estado === "error" ? " Se descarta tras varios intentos." : " Se reintenta."}`)
      return true
    }
  }

  // Analiza hasta vaciar la cola o hasta que la IA deje de responder.
  async function trabajar() {
    if (!activa || trabajando || Date.now() < pausadaHasta) return
    trabajando = true
    try {
      let reporte
      while (activa && (reporte = repo.siguienteEnCola())) {
        if (!(await analizarUno(reporte))) break
      }
    } catch (err) {
      registrar.error("Error en la cola de análisis:", err)
    } finally {
      trabajando = false
    }
  }

  return {
    // Retoma lo que quedó a medias si el servidor se cortó y revisa la cola
    // cada tanto (por si la IA volvió después de una pausa).
    iniciar() {
      if (activa) return
      activa = true
      const retomados = repo.reiniciarInterrumpidos()
      if (retomados) registrar.log(`Cola de análisis: se retoman ${retomados} reporte(s) interrumpido(s).`)
      temporizador = setInterval(() => { trabajar() }, revisionMs)
      temporizador.unref()
      return trabajar()
    },
    // Llamado al recibir un reporte nuevo: arranca enseguida si está libre.
    avisar() {
      return trabajar()
    },
    detener() {
      activa = false
      if (temporizador) clearInterval(temporizador)
    },
    get ocupada() {
      return trabajando
    },
  }
}

// La cola del servidor. Se crea al primer uso para no cargar la IA en
// módulos que solo la mencionan.
let colaDelServidor = null
function cola() {
  if (!colaDelServidor) {
    const { analizarBache } = require("./bacheService")
    const reportesRepo = require("../db/reportesRepo")
    const { UPLOADS_DIR } = require("../config/rutas")
    colaDelServidor = crearCola({ analizar: analizarBache, repo: reportesRepo, uploads: UPLOADS_DIR })
  }
  return colaDelServidor
}

module.exports = { crearCola, cola, iaNoDisponible, MAXIMO_INTENTOS }
