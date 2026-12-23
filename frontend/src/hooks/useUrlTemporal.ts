import { useEffect, useState } from "react"

// URL local (blob:) para mostrar la vista previa de un archivo elegido. Se
// libera al cambiar de archivo o al desmontar, para no retener memoria.
export function useUrlTemporal(archivo: File | null | undefined) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    // Crear y liberar la URL es sincronizar con un recurso externo del
    // navegador: es justo el caso para el que existe useEffect.
    const nueva = archivo ? URL.createObjectURL(archivo) : null
    // oxlint-disable-next-line react/set-state-in-effect
    setUrl(nueva)
    return () => {
      if (nueva) URL.revokeObjectURL(nueva)
    }
  }, [archivo])

  return url
}
