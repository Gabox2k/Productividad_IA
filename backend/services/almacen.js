// Dónde se guardan las fotos y videos de los reportes:
//   - En Cloudflare R2 si están R2_BUCKET y sus claves en backend/.env.
//   - Si no, en el disco, en UPLOADS_DIR (como antes).
// En los dos casos se sirven en /archivos-baches/<nombre>, así el frontend no
// cambia y las fotos de los reportes rechazados no quedan públicas en R2.
//
// Cada archivo tiene un nombre único (un UUID) y no se modifica después de
// guardarlo: solo se guarda, se lee y se borra.
const crypto = require("crypto")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { pipeline } = require("stream/promises")
const express = require("express")
const { cabecerasArchivosSubidos } = require("../middleware/seguridad")

// Solo nombres planos: nada de carpetas ni archivos ocultos.
const NOMBRE_VALIDO = /^[\w-]+\.[a-z0-9]{2,5}$/i
const TIPOS = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
  ".gif": "image/gif", ".bmp": "image/bmp",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".webm": "video/webm",
  ".avi": "video/x-msvideo", ".flv": "video/x-flv", ".wmv": "video/x-ms-wmv",
}

function tipoDe(nombre) {
  return TIPOS[path.extname(nombre).toLowerCase()] || "application/octet-stream"
}

function validarNombre(nombre) {
  if (typeof nombre !== "string" || !NOMBRE_VALIDO.test(nombre)) {
    throw new Error(`Nombre de archivo inválido: ${nombre}`)
  }
  return nombre
}

// --- Disco ---------------------------------------------------------------

function crearAlmacenDisco(carpeta) {
  const ruta = (nombre) => path.join(carpeta, validarNombre(nombre))
  return {
    tipo: "disco",
    descripcion: carpeta,

    // `origen` es un Buffer o la ruta de un archivo local.
    async guardar(nombre, origen) {
      await fs.promises.mkdir(carpeta, { recursive: true })
      if (Buffer.isBuffer(origen)) await fs.promises.writeFile(ruta(nombre), origen)
      else await fs.promises.copyFile(origen, ruta(nombre))
    },

    async borrar(nombre) {
      await fs.promises.rm(ruta(nombre), { force: true })
    },

    async existe(nombre) {
      return fs.existsSync(ruta(nombre))
    },

    // Una ruta local para leer el archivo (la IA y ffmpeg necesitan una).
    // `liberar()` borra la copia temporal, si hizo falta una.
    async aArchivoLocal(nombre) {
      return { ruta: ruta(nombre), liberar: async () => {} }
    },

    async copiarA(nombre, destino) {
      await fs.promises.copyFile(ruta(nombre), destino)
    },

    async *listar() {
      if (!fs.existsSync(carpeta)) return
      for (const nombre of await fs.promises.readdir(carpeta)) {
        if (!NOMBRE_VALIDO.test(nombre)) continue
        const info = await fs.promises.stat(path.join(carpeta, nombre))
        if (info.isFile()) yield { nombre, tamano: info.size }
      }
    },

    servir: express.static(carpeta, { dotfiles: "deny", index: false, setHeaders: cabecerasArchivosSubidos }),
  }
}

// --- Cloudflare R2 (o cualquier servicio compatible con S3) --------------

function crearAlmacenS3({ bucket, endpoint, accessKeyId, secretAccessKey, region = "auto", cliente, temporal = os.tmpdir() }) {
  const s3sdk = require("@aws-sdk/client-s3")
  const s3 = cliente ?? new s3sdk.S3Client({
    region,
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    // R2 no acepta las sumas de verificación nuevas del SDK en todas las operaciones.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  })
  const enviar = (Comando, datos) => s3.send(new Comando({ Bucket: bucket, ...datos }))
  const noExiste = (err) => err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404

  return {
    tipo: "r2",
    descripcion: `R2 (bucket ${bucket})`,

    async guardar(nombre, origen) {
      validarNombre(nombre)
      const esBuffer = Buffer.isBuffer(origen)
      await enviar(s3sdk.PutObjectCommand, {
        Key: nombre,
        Body: esBuffer ? origen : fs.createReadStream(origen),
        ContentLength: esBuffer ? origen.length : (await fs.promises.stat(origen)).size,
        ContentType: tipoDe(nombre),
      })
    },

    async borrar(nombre) {
      await enviar(s3sdk.DeleteObjectCommand, { Key: validarNombre(nombre) })
    },

    async existe(nombre) {
      try {
        await enviar(s3sdk.HeadObjectCommand, { Key: validarNombre(nombre) })
        return true
      } catch (err) {
        if (noExiste(err)) return false
        throw err
      }
    },

    async copiarA(nombre, destino) {
      const { Body } = await enviar(s3sdk.GetObjectCommand, { Key: validarNombre(nombre) })
      try {
        await pipeline(Body, fs.createWriteStream(destino))
      } catch (err) {
        await fs.promises.rm(destino, { force: true })
        throw err
      }
    },

    async aArchivoLocal(nombre) {
      const carpeta = await fs.promises.mkdtemp(path.join(temporal, "r2-"))
      const ruta = path.join(carpeta, validarNombre(nombre))
      const liberar = () => fs.promises.rm(carpeta, { recursive: true, force: true })
      try {
        await this.copiarA(nombre, ruta)
      } catch (err) {
        await liberar()
        throw err
      }
      return { ruta, liberar }
    },

    async *listar() {
      let ContinuationToken
      do {
        const r = await enviar(s3sdk.ListObjectsV2Command, { ContinuationToken })
        for (const o of r.Contents ?? []) {
          if (NOMBRE_VALIDO.test(o.Key)) yield { nombre: o.Key, tamano: o.Size }
        }
        ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined
      } while (ContinuationToken)
    },

    // Reenvía el archivo desde R2, con soporte de rangos (los videos se
    // reproducen de a partes) y de caché del navegador.
    async servir(req, res, next) {
      if (req.method !== "GET" && req.method !== "HEAD") return next()
      const nombre = decodeURIComponent(req.path.replace(/^\/+/, ""))
      if (!NOMBRE_VALIDO.test(nombre)) return next()
      let r
      try {
        r = await enviar(s3sdk.GetObjectCommand, {
          Key: nombre,
          Range: req.headers.range,
          IfNoneMatch: req.headers["if-none-match"],
        })
      } catch (err) {
        const estado = err?.$metadata?.httpStatusCode
        if (estado === 304) return res.status(304).end()
        if (noExiste(err)) return next()
        if (estado === 416) return res.status(416).end()
        return next(err)
      }
      cabecerasArchivosSubidos(res)
      res.status(r.ContentRange ? 206 : 200)
      res.set({
        // El tipo sale de la extensión, no de lo que diga R2.
        "Content-Type": tipoDe(nombre),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400",
        ...(r.ContentLength !== undefined ? { "Content-Length": String(r.ContentLength) } : {}),
        ...(r.ContentRange ? { "Content-Range": r.ContentRange } : {}),
        ...(r.ETag ? { ETag: r.ETag } : {}),
        ...(r.LastModified ? { "Last-Modified": r.LastModified.toUTCString() } : {}),
      })
      if (req.method === "HEAD") {
        r.Body?.destroy?.()
        return res.end()
      }
      try {
        await pipeline(r.Body, res)
      } catch (err) {
        // El navegador cortó la descarga (por ejemplo, saltó a otra parte del video).
        if (err.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(`No se pudo enviar ${nombre} desde R2:`, err.message)
      }
    },
  }
}

// --- Configuración -------------------------------------------------------

function configuracionR2(entorno = process.env) {
  const valor = (clave) => entorno[clave]?.trim() || ""
  const bucket = valor("R2_BUCKET")
  if (!bucket) return null
  const faltan = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((clave) => !valor(clave))
  // R2_ENDPOINT permite usar otro servicio compatible con S3 (MinIO, etc.).
  const endpoint = valor("R2_ENDPOINT") || (valor("R2_ACCOUNT_ID") && `https://${valor("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`)
  if (!endpoint) faltan.push("R2_ACCOUNT_ID")
  if (faltan.length) throw new Error(`Para guardar las fotos en R2 faltan en backend/.env: ${faltan.join(", ")}.`)
  return { bucket, endpoint, accessKeyId: valor("R2_ACCESS_KEY_ID"), secretAccessKey: valor("R2_SECRET_ACCESS_KEY") }
}

let almacenDelServidor = null
function almacen() {
  if (!almacenDelServidor) {
    const { UPLOADS_DIR } = require("../config/rutas")
    const r2 = configuracionR2()
    almacenDelServidor = r2 ? crearAlmacenS3(r2) : crearAlmacenDisco(UPLOADS_DIR)
  }
  return almacenDelServidor
}

function nombreNuevo(extension) {
  return `${crypto.randomUUID()}${extension.toLowerCase()}`
}

module.exports = { almacen, crearAlmacenDisco, crearAlmacenS3, configuracionR2, nombreNuevo, NOMBRE_VALIDO, tipoDe }
