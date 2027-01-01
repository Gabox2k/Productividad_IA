// Carga filas completas (con sus id) en una base PostgreSQL vacía. Lo usan la
// migración desde SQLite (scripts/migrar-desde-sqlite.js) y la restauración
// de un respaldo (scripts/restaurar.js).
const fs = require("fs")
const path = require("path")
const { NOMBRE_VALIDO } = require("../services/almacen")

// En orden: cada tabla solo apunta a las anteriores.
const TABLAS = [
  {
    nombre: "usuarios",
    orden: "id",
    columnas: ["id", "nombre", "email", "password_hash", "rol", "creado_en", "version_sesion"],
  },
  {
    nombre: "reportes_baches",
    orden: "id",
    columnas: [
      "id", "usuario_id", "archivo_path", "archivo_tipo", "direccion", "latitud", "longitud",
      "nivel_peligro", "categoria", "dimension_estimada", "profundidad_estimada", "ubicacion_en_via",
      "descripcion", "comentario_incidente", "riesgos", "recomendacion", "estado", "creado_en",
      "reparado_en", "reparado_por", "reparacion_foto_path", "reparacion_materiales",
      "reparacion_confirmada", "reparacion_ronda", "en_progreso_por", "en_progreso_hasta",
      "origen_pages_id", "analisis_estado", "analisis_intentos",
    ],
  },
  {
    nombre: "votos_reparacion",
    orden: "reporte_id, ronda, usuario_id",
    columnas: ["reporte_id", "ronda", "usuario_id", "voto", "creado_en"],
  },
]
const FECHAS = new Set(["creado_en", "reparado_en", "en_progreso_hasta"])

// SQLite guardaba las fechas como texto en UTC sin zona ("2026-12-23 14:05:00");
// PostgreSQL las tomaría como hora local. Se les agrega la zona.
function fecha(valor) {
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(valor)) {
    return `${valor.replace(" ", "T")}Z`
  }
  return valor ?? null
}

class SoloPrueba extends Error {}

// `tablas` es { usuarios: [...], reportes_baches: [...], votos_reparacion: [...] }.
// Con `soloProbar`, hace todo y al final lo deshace: sirve para ver si los
// datos entran sin tocar la base.
async function importarTablas(db, tablas, { soloProbar = false } = {}) {
  let cuentas
  try {
    await db.transaccion(async (tx) => {
      for (const { nombre } of TABLAS) {
        const { n } = await tx.uno(`SELECT COUNT(*)::int AS n FROM ${nombre}`)
        if (n > 0) {
          throw new Error(`La base de destino ya tiene datos (${n} fila(s) en ${nombre}). La importación solo se hace sobre una base vacía.`)
        }
      }
      cuentas = {}
      for (const { nombre, columnas } of TABLAS) {
        const filas = tablas[nombre] ?? []
        for (const fila of filas) {
          const presentes = columnas.filter((c) => fila[c] !== undefined)
          await tx.query(
            `INSERT INTO ${nombre} (${presentes.join(", ")}) VALUES (${presentes.map((_, i) => `$${i + 1}`).join(", ")})`,
            presentes.map((c) => (FECHAS.has(c) ? fecha(fila[c]) : fila[c]))
          )
        }
        cuentas[nombre] = filas.length
      }
      // Los id nuevos siguen después de los importados.
      for (const nombre of ["usuarios", "reportes_baches"]) {
        await tx.query(`SELECT setval(pg_get_serial_sequence('${nombre}', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM ${nombre}`)
      }
      if (soloProbar) throw new SoloPrueba()
    })
  } catch (err) {
    if (!(err instanceof SoloPrueba)) throw err
  }
  return cuentas
}

// Los archivos que usan los reportes (la foto del bache y la de la reparación).
function archivosUsados(tablas) {
  const nombres = new Set()
  for (const r of tablas.reportes_baches ?? []) {
    // Los rechazados ya no tienen foto: se borró al ver que no era un bache.
    if (r.archivo_path && r.analisis_estado !== "rechazado") nombres.add(r.archivo_path)
    if (r.reparacion_foto_path) nombres.add(r.reparacion_foto_path)
  }
  return [...nombres]
}

// Sube al almacén (disco o R2) los archivos de `carpeta` que usan los
// reportes. Los que ya están no se vuelven a subir, así se puede repetir.
async function copiarFotos(almacen, carpeta, nombres, { registrar = console } = {}) {
  const resultado = { subidos: 0, yaEstaban: 0, faltantes: [] }
  for (const nombre of nombres) {
    const origen = path.join(carpeta, nombre)
    if (!NOMBRE_VALIDO.test(nombre) || !fs.existsSync(origen)) {
      resultado.faltantes.push(nombre)
      continue
    }
    if (await almacen.existe(nombre)) {
      resultado.yaEstaban++
      continue
    }
    await almacen.guardar(nombre, origen)
    resultado.subidos++
    registrar.log?.(`  ${nombre}`)
  }
  return resultado
}

module.exports = { TABLAS, importarTablas, archivosUsados, copiarFotos, fecha }
