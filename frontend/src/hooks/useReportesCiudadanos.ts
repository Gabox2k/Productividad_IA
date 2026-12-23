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
    // Con la pestaña oculta (otra app en primer plano, pantalla apagada) no se
    // consulta: nadie ve el mapa. Al volver se actualiza en el momento.
    const intervalo = window.setInterval(() => {
      if (!document.hidden) cargar()
    }, 18000)
    const alVolver = () => {
      if (!document.hidden) cargar()
    }
    window.addEventListener("focus", alVolver)
    document.addEventListener("visibilitychange", alVolver)
    return () => {
      ultimaCarga.current++
      window.clearInterval(intervalo)
      window.removeEventListener("focus", alVolver)
      document.removeEventListener("visibilitychange", alVolver)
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
