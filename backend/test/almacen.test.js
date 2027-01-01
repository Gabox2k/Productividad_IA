const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { Readable } = require("node:stream")
const express = require("express")
const s3sdk = require("@aws-sdk/client-s3")
const { crearAlmacenS3, configuracionR2 } = require("../services/almacen")

// Un R2 de mentira: guarda los objetos en memoria y responde como el SDK.
function r2Falso() {
  const objetos = new Map()
  const pedidos = []
  const error = (name, httpStatusCode) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode } })
  async function send(comando) {
    const { Key, Body, Range, ContentType, IfNoneMatch } = comando.input
    pedidos.push(comando.constructor.name)
    if (comando instanceof s3sdk.PutObjectCommand) {
      let contenido = Body
      if (!Buffer.isBuffer(Body)) {
        const partes = []
        for await (const parte of Body) partes.push(parte)
        contenido = Buffer.concat(partes)
      }
      objetos.set(Key, { contenido, tipo: ContentType, etag: `"${Key.length}-${contenido.length}"` })
      return {}
    }
    const objeto = objetos.get(Key)
    if (comando instanceof s3sdk.DeleteObjectCommand) {
      objetos.delete(Key)
      return {}
    }
    if (comando instanceof s3sdk.ListObjectsV2Command) {
      return { Contents: [...objetos].map(([k, o]) => ({ Key: k, Size: o.contenido.length })), IsTruncated: false }
    }
    if (!objeto) throw error(comando instanceof s3sdk.HeadObjectCommand ? "NotFound" : "NoSuchKey", 404)
    if (comando instanceof s3sdk.HeadObjectCommand) return { ContentLength: objeto.contenido.length }
    if (comando instanceof s3sdk.GetObjectCommand) {
      if (IfNoneMatch === objeto.etag) throw error("NotModified", 304)
      let contenido = objeto.contenido
      let ContentRange
      const rango = /^bytes=(\d+)-(\d*)$/.exec(Range ?? "")
      if (rango) {
        const desde = Number(rango[1])
        const hasta = rango[2] ? Number(rango[2]) : contenido.length - 1
        contenido = contenido.subarray(desde, hasta + 1)
        ContentRange = `bytes ${desde}-${hasta}/${objeto.contenido.length}`
      }
      return { Body: Readable.from([contenido]), ContentLength: contenido.length, ContentRange, ETag: objeto.etag }
    }
    throw new Error(`Comando inesperado: ${comando.constructor.name}`)
  }
  return { cliente: { send }, objetos, pedidos }
}

test("las fotos se guardan en R2 y se sirven desde el servidor con rangos y caché", async (t) => {
  const { cliente, objetos } = r2Falso()
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-r2-"))
  t.after(() => fs.rmSync(temporal, { recursive: true, force: true }))
  const almacen = crearAlmacenS3({ bucket: "baches", cliente, temporal })

  await almacen.guardar("foto.jpg", Buffer.from("contenido de la foto"))
  const video = path.join(temporal, "origen.mp4")
  fs.writeFileSync(video, "0123456789")
  await almacen.guardar("video.mp4", video)
  assert.equal(objetos.get("foto.jpg").tipo, "image/jpeg")
  assert.equal(objetos.get("video.mp4").contenido.toString(), "0123456789")
  assert.equal(await almacen.existe("foto.jpg"), true)
  assert.equal(await almacen.existe("otra.jpg"), false)
  await assert.rejects(almacen.guardar("../fuera.jpg", Buffer.from("x")), /inválido/)

  // La IA recibe una copia local, que se borra al terminar.
  const local = await almacen.aArchivoLocal("foto.jpg")
  assert.equal(fs.readFileSync(local.ruta, "utf8"), "contenido de la foto")
  await local.liberar()
  assert.ok(!fs.existsSync(local.ruta))

  const listados = []
  for await (const archivo of almacen.listar()) listados.push(archivo)
  assert.deepEqual(listados.sort((a, b) => a.nombre.localeCompare(b.nombre)), [
    { nombre: "foto.jpg", tamano: 20 }, { nombre: "video.mp4", tamano: 10 },
  ])

  const app = express()
  app.use("/archivos-baches", almacen.servir)
  app.use((req, res) => res.status(404).end())
  const servidor = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)) })
  t.after(() => new Promise((resolve) => { servidor.close(resolve); servidor.closeAllConnections() }))
  const base = `http://127.0.0.1:${servidor.address().port}/archivos-baches`

  const foto = await fetch(`${base}/foto.jpg`)
  assert.equal(foto.status, 200)
  assert.equal(foto.headers.get("content-type"), "image/jpeg")
  assert.match(foto.headers.get("content-security-policy"), /sandbox/)
  assert.equal(await foto.text(), "contenido de la foto")

  // El navegador pide los videos de a partes.
  const parte = await fetch(`${base}/video.mp4`, { headers: { Range: "bytes=2-5" } })
  assert.equal(parte.status, 206)
  assert.equal(parte.headers.get("content-range"), "bytes 2-5/10")
  assert.equal(await parte.text(), "2345")

  const otraVez = await fetch(`${base}/foto.jpg`, { headers: { "If-None-Match": foto.headers.get("etag") } })
  assert.equal(otraVez.status, 304)
  assert.equal((await fetch(`${base}/no-existe.jpg`)).status, 404)
  assert.equal((await fetch(`${base}/..%2F.env`)).status, 404)

  await almacen.borrar("foto.jpg")
  assert.equal((await fetch(`${base}/foto.jpg`)).status, 404)
})

test("la configuración de R2 avisa qué falta", () => {
  assert.equal(configuracionR2({}), null)
  assert.throws(() => configuracionR2({ R2_BUCKET: "baches" }), /R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID/)
  assert.deepEqual(
    configuracionR2({ R2_BUCKET: "baches", R2_ACCOUNT_ID: "abc123", R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secreto" }),
    { bucket: "baches", endpoint: "https://abc123.r2.cloudflarestorage.com", accessKeyId: "id", secretAccessKey: "secreto" }
  )
})
