// Copia a la base local los reportes que los vecinos hicieron desde la demo de
// GitHub Pages. Esos reportes esperan en el buzón del Worker de Cloudflare
// hasta que este servidor los descarga y los borra de allá.
const crypto = require("crypto")
const fs = require("fs")
const path = require("path")
const bcrypt = require("bcryptjs")
const db = require("../db/database")
const { guardarImagen } = require("./archivosService")
const reportesRepo = require("../db/reportesRepo")
const usuariosRepo = require("../db/usuariosRepo")

const UPLOADS_DIR = path.resolve(__dirname, "../uploads_baches")
const EMAIL_VECINOS = "vecinos-pages@baches.local"
const CATEGORIAS = new Set(["BAJO", "MEDIO", "ALTO", "CRÍTICO", "CRITICO"])
const DETALLES = ["dimension_estimada", "profundidad_estimada", "ubicacion_en_via", "descripcion", "riesgos", "recomendacion"]

// Cuenta a nombre de la cual quedan los reportes de Pages. Nadie puede entrar
// con ella: su contraseña es aleatoria y no se guarda en ningún lado.
function usuarioVecinos() {
  const existente = usuariosRepo.buscarPorEmail(EMAIL_VECINOS)
  if (existente) return existente
  return usuariosRepo.crear({
    nombre: "Vecinos (GitHub Pages)",
    email: EMAIL_VECINOS,
    password_hash: bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10),
  })
}

function texto(valor, max = 500) {
  return typeof valor === "string" && valor.trim() ? valor.trim().slice(0, max) : null
}

// Devuelve los campos listos para la base, o null si el reporte no es válido.
function leerReporte(r) {
  const a = r?.analisis
  const direccion = texto(r?.direccion)
  if (typeof r?.id !== "string" || !/^[0-9a-f-]{36}$/i.test(r.id) || !direccion) return null
  if (!(r.latitud >= -90 && r.latitud <= 90) || !(r.longitud >= -180 && r.longitud <= 180)) return null
  if (!a || !CATEGORIAS.has(a.categoria) || !Number.isInteger(a.nivel_peligro) || a.nivel_peligro < 1 || a.nivel_peligro > 10) return null
  const detalles = Object.fromEntries(DETALLES.map(campo => [campo, texto(a[campo], 1000)]))
  if (Object.values(detalles).some(v => v === null)) return null
  return {
    direccion, latitud: r.latitud, longitud: r.longitud,
    comentario_incidente: texto(r.comentario),
    nivel_peligro: a.nivel_peligro, categoria: a.categoria, ...detalles,
  }
}

function yaImportado(id) {
  return db.prepare("SELECT 1 FROM reportes_baches WHERE origen_pages_id = ?").get(id) !== undefined
}

function crearSincronizador({ url, token, fetch: pedir = globalThis.fetch, registrar = console } = {}) {
  const base = url.replace(/\/+$/, "")
  const headers = { Authorization: `Bearer ${token}` }

  async function pedido(ruta, opciones = {}) {
    const res = await pedir(base + "/sincronizar" + ruta, { ...opciones, headers, signal: AbortSignal.timeout(20000) })
    if (!res.ok && res.status !== 404) throw new Error(`El buzón respondió ${res.status} en ${ruta || "/"}`)
    return res
  }

  async function importar(r) {
    if (yaImportado(r.id)) return false
    const datos = leerReporte(r)
    if (!datos) {
      registrar.warn(`Reporte ${r?.id} de GitHub Pages descartado: datos inválidos.`)
      return false
    }
    const res = await pedido(`/${r.id}/foto`)
    if (res.status === 404) return false
    const foto = Buffer.from(await res.arrayBuffer())
    if (foto.length < 4 || foto[0] !== 0xff || foto[1] !== 0xd8) {
      // Un reporte con una foto rota se descarta (y se borra del buzón): si
      // tirara un error, quedaría trabando la cola para siempre.
      registrar.warn(`Reporte ${r.id} de GitHub Pages descartado: la foto no es un JPEG.`)
      return false
    }
    // Sin metadatos, igual que las fotos que se suben al servidor.
    let nombre
    try {
      nombre = await guardarImagen(foto, UPLOADS_DIR)
    } catch (err) {
      // Una foto que no se puede decodificar no se va a arreglar sola: se
      // descarta. Cualquier otro error (disco lleno, etc.) se reintenta.
      if (!/input|unsupported|corrupt|jpeg|vips/i.test(err.message)) throw err
      registrar.warn(`Reporte ${r.id} de GitHub Pages descartado: la foto está dañada.`)
      return false
    }
    try {
      const nuevo = reportesRepo.crear({
        ...datos, usuario_id: usuarioVecinos().id, archivo_path: nombre, archivo_tipo: "imagen",
      })
      db.prepare("UPDATE reportes_baches SET origen_pages_id = ? WHERE id = ?").run(r.id, nuevo.id)
    } catch (err) {
      fs.rmSync(path.join(UPLOADS_DIR, nombre), { force: true })
      throw err
    }
    return true
  }

  // Una pasada: trae lo pendiente, lo guarda y recién después lo borra del
  // buzón. Si algo falla a mitad, el reporte queda allá para la próxima vez.
  async function sincronizar() {
    const { reportes = [] } = await (await pedido("")).json()
    let importados = 0
    for (const r of reportes) {
      try {
        if (await importar(r)) importados++
      } catch (err) {
        // Un reporte que falla queda en el buzón para el próximo intento, pero
        // no frena la importación de los demás.
        registrar.warn(`No se pudo importar el reporte ${r?.id} de GitHub Pages:`, err.message)
        continue
      }
      if (typeof r?.id === "string") await pedido(`/${encodeURIComponent(r.id)}`, { method: "DELETE" })
    }
    if (importados) registrar.log(`Se importaron ${importados} reporte(s) desde GitHub Pages.`)
    return importados
  }

  return { sincronizar }
}

function iniciarSincronizacionPages(intervaloMs = 30000) {
  const url = process.env.PAGES_BUZON_URL?.trim()
  const token = process.env.PAGES_SYNC_TOKEN?.trim()
  if (!url || !token) {
    console.log("Sincronización con GitHub Pages desactivada: faltan PAGES_BUZON_URL o PAGES_SYNC_TOKEN en backend/.env.")
    return null
  }
  const { sincronizar } = crearSincronizador({ url, token })
  let enCurso = false
  let ultimoError = ""
  const ciclo = async () => {
    if (enCurso) return
    enCurso = true
    try {
      await sincronizar()
      ultimoError = ""
    } catch (err) {
      // Sin internet o con el Worker caído, avisa una sola vez y sigue probando.
      if (err.message !== ultimoError) console.warn("No se pudo sincronizar con GitHub Pages:", err.message)
      ultimoError = err.message
    } finally {
      enCurso = false
    }
  }
  ciclo()
  const temporizador = setInterval(ciclo, intervaloMs)
  temporizador.unref()
  console.log("Sincronización con GitHub Pages activa: se revisa el buzón cada", intervaloMs / 1000, "segundos.")
  return temporizador
}

module.exports = { crearSincronizador, iniciarSincronizacionPages, leerReporte }
