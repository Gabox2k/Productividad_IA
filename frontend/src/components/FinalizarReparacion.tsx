import { useEffect, useRef, useState, type FormEvent } from "react"
import { api } from "../services/api"
import { archivoDeEjemplo, esDemo, fotoReparado } from "../services/demo"
import type { Reporte } from "../types"

// Mismos límites que valida el backend, para avisarle al trabajador antes de
// que haga el viaje de subida (en la calle, con datos móviles).
const MIN_MATERIALES = 5
const MAX_MATERIALES = 500
const MAX_FOTO_BYTES = 15 * 1024 * 1024

export function FinalizarReparacion({
  reporte,
  onListo,
  onCancelar,
}: {
  reporte: Reporte
  onListo: () => void
  onCancelar: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [foto, setFoto] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [materiales, setMateriales] = useState(esDemo ? "Mezcla asfáltica y compactadora manual." : "")
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!foto) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(foto)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [foto])

  function elegirFoto(archivo: File | null) {
    setError(null)
    if (archivo && !archivo.type.startsWith("image/")) {
      setError("La constancia tiene que ser una foto, no un video.")
      return
    }
    if (archivo && archivo.size > MAX_FOTO_BYTES) {
      setError("La foto es demasiado grande (máximo 15MB).")
      return
    }
    setFoto(archivo)
  }

  const materialesLimpios = materiales.trim()
  const completo = (esDemo || foto !== null) && materialesLimpios.length >= MIN_MATERIALES

  async function manejarSubmit(e: FormEvent) {
    e.preventDefault()
    if (!completo) return

    setEnviando(true)
    setError(null)
    try {
      const evidencia = esDemo ? await archivoDeEjemplo(fotoReparado) : foto
      if (!evidencia) throw new Error("Elegí una foto de la reparación.")
      await api.marcarReparado(reporte.id, { foto: evidencia, materiales: materialesLimpios })
      onListo()
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar la reparación.")
      setEnviando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5">
        <h2 className="text-lg font-bold text-neutral-900">Registrar reparación</h2>
        <p className="mt-1 text-sm text-neutral-500">{reporte.direccion}</p>

        <form onSubmit={manejarSubmit} className="mt-4 flex flex-col gap-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">
              {esDemo ? "Foto de reparación de ejemplo" : <>Foto del bache reparado <span className="text-red-600">*</span></>}
            </label>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              // En el celular abre la cámara trasera directamente: la foto
              // tiene que ser del bache ya reparado, acá y ahora.
              capture="environment"
              className="hidden"
              onChange={(e) => elegirFoto(e.target.files?.[0] || null)}
            />
            {esDemo ? (
              <img src={fotoReparado} alt="Parche de asfalto después de la reparación" className="max-h-56 rounded-lg object-contain" />
            ) : previewUrl ? (
              <div className="flex flex-col items-start gap-2">
                <img src={previewUrl} alt="Bache reparado" className="max-h-56 rounded-lg object-contain" />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-xs font-semibold text-neutral-500 underline hover:text-neutral-800"
                >
                  Cambiar foto
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex min-h-32 w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-300 p-4 text-center transition-colors hover:border-neutral-400"
              >
                <span className="mb-2 text-3xl">📷</span>
                <span className="text-sm text-neutral-600">Tomar o elegir una foto</span>
                <span className="mt-1 text-xs text-neutral-400">Obligatoria (máx. 15MB)</span>
              </button>
            )}
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-700">
              Materiales y elementos usados <span className="text-red-600">*</span>
            </label>
            <textarea
              value={materiales}
              onChange={(e) => setMateriales(e.target.value.slice(0, MAX_MATERIALES))}
              rows={3}
              placeholder="Ej: 2 bolsas de asfalto en frío, compactadora manual, pala y carretilla."
              className="w-full resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
            <p className="mt-1 text-xs text-neutral-400">
              {materialesLimpios.length < MIN_MATERIALES
                ? `Contá brevemente qué usaste (mínimo ${MIN_MATERIALES} caracteres).`
                : `${materiales.length}/${MAX_MATERIALES} caracteres.`}
            </p>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!completo || enviando}
              className="flex-1 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-60"
            >
              {enviando ? "Registrando…" : "Confirmar reparación"}
            </button>
            <button
              type="button"
              onClick={onCancelar}
              disabled={enviando}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
