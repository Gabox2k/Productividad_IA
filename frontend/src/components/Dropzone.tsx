import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react"

export function Dropzone({ archivo, onArchivo, soloFoto = false }: {
  archivo: File | null
  onArchivo: (file: File | null) => void
  soloFoto?: boolean
}) {
  const galeriaRef = useRef<HTMLInputElement>(null)
  const camaraRef = useRef<HTMLInputElement>(null)
  const [arrastrando, setArrastrando] = useState(false)

  function elegirArchivo(e: ChangeEvent<HTMLInputElement>) {
    const archivoElegido = e.currentTarget.files?.[0]
    if (archivoElegido) onArchivo(archivoElegido)
    e.currentTarget.value = ""
  }

  function manejarDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setArrastrando(false)
    const file = e.dataTransfer.files?.[0]
    if (file) onArchivo(file)
  }

  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const esVideo = archivo?.type.startsWith("video/")

  useEffect(() => {
    if (!archivo) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(archivo)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [archivo])

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setArrastrando(true)
      }}
      onDragLeave={() => setArrastrando(false)}
      onDrop={manejarDrop}
      className={`flex min-h-56 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
        arrastrando ? "border-amber-400 bg-amber-50" : "border-neutral-300 hover:border-neutral-400"
      }`}
    >
      <input
        ref={galeriaRef}
        type="file"
        accept={soloFoto ? "image/*" : "image/*,video/*"}
        aria-label={soloFoto ? "Elegir foto del bache" : "Elegir foto o video del bache"}
        className="hidden"
        onChange={elegirArchivo}
      />
      <input
        ref={camaraRef}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Tomar foto del bache"
        className="hidden"
        onChange={elegirArchivo}
      />

      {previewUrl && (
        esVideo ? (
          <video src={previewUrl} controls className="max-h-48 rounded-lg" />
        ) : (
          <img src={previewUrl} alt="Vista previa" className="max-h-48 rounded-lg object-contain" />
        )
      )}
      <div className="flex w-full flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => camaraRef.current?.click()}
          className="hidden min-h-11 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-amber-300 max-md:inline-flex [@media(any-pointer:coarse)]:inline-flex">
          <span aria-hidden="true">📷</span> Tomar foto
        </button>
        <button type="button" onClick={() => galeriaRef.current?.click()}
          className="min-h-11 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50">
          Elegir de la galería
        </button>
      </div>
      <p className="text-xs text-neutral-500">{soloFoto ? "JPG, PNG, WebP, GIF o BMP · hasta 15 MB" : "Imágenes o video (máx. 50 MB)"}</p>

      {archivo && (
        <button
          type="button"
          onClick={() => onArchivo(null)}
          className="text-xs font-semibold text-neutral-500 underline hover:text-neutral-800"
        >
          Quitar archivo
        </button>
      )}
    </div>
  )
}
