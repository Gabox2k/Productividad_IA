import { useState } from "react"
import { api, ApiError } from "../services/api"
import type { Reporte, RespuestaReparacion } from "../types"
import { EvidenciaReparacion } from "./EvidenciaReparacion"

type Decision = "confirmar" | "rechazar"

export function ConfirmarReparacion({
  reporte,
  onCambio,
}: {
  reporte: Reporte
  onCambio: (respuesta?: RespuestaReparacion) => Promise<void>
}) {
  const [procesando, setProcesando] = useState<Decision | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function responder(decision: Decision) {
    setProcesando(decision)
    setError(null)
    try {
      const enviar = decision === "confirmar" ? api.confirmarReparacion : api.rechazarReparacion
      const respuesta = await enviar(reporte.id)
      await onCambio(respuesta)
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar tu respuesta.")
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) await onCambio()
    } finally {
      setProcesando(null)
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3">
      <p className="text-xs font-medium text-amber-900">¿Confirmás que este bache ya fue reparado?</p>
      <EvidenciaReparacion reporte={reporte} />
      <div className="flex gap-2">
        <button
          onClick={() => responder("confirmar")}
          disabled={procesando !== null}
          className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-700 disabled:opacity-60"
        >
          {procesando === "confirmar" ? "Enviando…" : "✅ Sí, está reparado"}
        </button>
        <button
          onClick={() => responder("rechazar")}
          disabled={procesando !== null}
          className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
        >
          {procesando === "rechazar" ? "Enviando…" : "❌ Sigue roto"}
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}
