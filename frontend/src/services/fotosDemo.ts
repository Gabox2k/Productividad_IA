const prefijo = "foto-local:"
const almacen = "fotos"
const formatos = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp"]
const urls = new Map<string, Promise<string>>()
let conexion: Promise<IDBDatabase> | undefined

function abrirBase(): Promise<IDBDatabase> {
  if (!conexion) {
    conexion = new Promise<IDBDatabase>((resolve, reject) => {
      const solicitud = indexedDB.open("analizador-baches:demo:fotos", 1)
      solicitud.onupgradeneeded = () => solicitud.result.createObjectStore(almacen)
      solicitud.onerror = () => reject(solicitud.error)
      solicitud.onsuccess = () => {
        const db = solicitud.result
        db.onversionchange = () => { db.close(); conexion = undefined }
        db.onclose = () => { conexion = undefined }
        resolve(db)
      }
    }).catch(error => {
      conexion = undefined
      throw error
    })
  }
  return conexion
}

async function operar<T>(modo: IDBTransactionMode, pedir: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrirBase()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(almacen, modo)
    const solicitud = pedir(tx.objectStore(almacen))
    tx.oncomplete = () => resolve(solicitud.result)
    tx.onabort = () => reject(tx.error ?? solicitud.error)
  })
}

export function validarFotoLocal(foto: File): void {
  if (!formatos.includes(foto.type) || !foto.size) throw new Error("Elegí una foto JPG, PNG, WebP, GIF o BMP.")
  if (foto.size > 15 * 1024 * 1024) throw new Error("La foto supera el máximo de 15 MB.")
}

export async function guardarFotoLocal(foto: File): Promise<string> {
  validarFotoLocal(foto)
  const referencia = prefijo + crypto.randomUUID()
  try {
    await operar("readwrite", store => store.add(foto, referencia))
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      throw new Error("No hay espacio en este navegador para guardar la foto.")
    }
    throw new Error("No se pudo guardar la foto en este navegador. Revisá el almacenamiento disponible.")
  }
  return referencia
}

export async function eliminarFotoLocal(referencia: string) {
  if (!referencia.startsWith(prefijo)) return
  await operar("readwrite", store => store.delete(referencia))
  const url = await urls.get(referencia)
  if (url) URL.revokeObjectURL(url)
  urls.delete(referencia)
}

// Los reportes conservan la clave de IndexedDB. Cada documento crea sus URLs
// temporales al mostrar las fotos y las reutiliza al actualizar el listado.
export function urlFotoDemo(referencia: string): Promise<string> {
  if (!referencia.startsWith(prefijo)) return Promise.resolve(referencia)
  const existente = urls.get(referencia)
  if (existente) return existente
  const pendiente = operar<Blob | undefined>("readonly", store => store.get(referencia)).then(foto => {
    if (!foto) throw new Error("La foto ya no está en este navegador.")
    return URL.createObjectURL(foto)
  }).catch(error => {
    urls.delete(referencia)
    throw error
  })
  urls.set(referencia, pendiente)
  return pendiente
}
