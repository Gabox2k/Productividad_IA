import type { Reporte } from "../types"

// Cómo va el análisis de la IA de un reporte propio.
export function EstadoAnalisis({ reporte }: { reporte: Reporte }) {
  switch (reporte.analisis_estado) {
    case "pendiente":
      return (
        <span className="inline-flex rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-800">
          ⏳ En cola{reporte.analisis_posicion ? ` (lugar ${reporte.analisis_posicion})` : ""}
        </span>
      )
    case "analizando":
      return (
        <span className="inline-flex rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-800">
          🔎 Analizando…
        </span>
      )
    case "rechazado":
      return (
        <span className="inline-flex rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-semibold text-neutral-600">
          🚫 No se detectó un bache
        </span>
      )
    case "error":
      return (
        <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700">
          ⚠️ No se pudo analizar
        </span>
      )
    default:
      return null
  }
}
