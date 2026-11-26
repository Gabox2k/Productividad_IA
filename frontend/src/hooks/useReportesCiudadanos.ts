import { useCallback, useEffect, useRef, useState } from "react"
import type { Reporte, RespuestaReparacion } from "../types"

export function useReportesCiudadanos(listar: () => Promise<Reporte[]>) {
  const [reportes, setReportes] = useState<Reporte[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const ultimaCarga = useRef(0)

  const cargar = useCallback(() => {
    const carga = ultimaCarga.current + 1
    ultimaCarga.current = carga
    return listar()
      .then((datos) => {
        if (carga !== ultimaCarga.current) return
        setReportes(datos)
        setError(null)
        setCargando(false)
      })
      .catch((err) => {
        if (carga !== ultimaCarga.current) return
        setError(err instanceof Error ? err.message : "No se pudieron cargar los reportes.")
        setCargando(false)
      })
  }, [listar])

  useEffect(() => {
    cargar()
    const intervalo = window.setInterval(cargar, 18000)
    window.addEventListener("focus", cargar)
    return () => {
      ultimaCarga.current++
      window.clearInterval(intervalo)
      window.removeEventListener("focus", cargar)
    }
  }, [cargar])

  function actualizarReparacion(respuesta?: RespuestaReparacion) {
    if (respuesta) {
      setReportes((actuales) => actuales.map((r) => r.id === respuesta.id ? { ...r, ...respuesta } : r))
    }
    return cargar()
  }

  return { reportes, cargando, error, actualizarReparacion }
}
