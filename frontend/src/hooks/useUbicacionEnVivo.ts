import { useEffect, useState } from "react"
import { useAuth } from "../context/auth"
import { coordenadasDelGPS, type Coordenadas } from "../utils/distancia"
import { esDemo, perfiles, ubicacionDemo } from "../services/demo"

function mensajeError(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return "Activá el permiso de ubicación para ver tu posición en el mapa."
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return "No se pudo determinar tu ubicación actual."
  }
  return "Se agotó el tiempo de espera para obtener tu ubicación."
}

// Sigue la posición del dispositivo mientras el componente esté montado
// (a diferencia de un pedido puntual con getCurrentPosition).
export function useUbicacionEnVivo() {
  const { usuario } = useAuth()
  const usarEjemplo = esDemo && Object.values(perfiles).some(perfil => perfil.id === usuario?.id)
  const usarGPS = Boolean(usuario) && !usarEjemplo
  const [ubicacion, setUbicacion] = useState<Coordenadas | null>(null)
  const [error, setError] = useState<string | null>(null)

  const sinSoporte = usarGPS && !navigator.geolocation

  useEffect(() => {
    if (!usarGPS || !navigator.geolocation) return

    const watchId = navigator.geolocation.watchPosition(
      (posicion) => {
        const coords = coordenadasDelGPS(posicion.coords)
        setUbicacion(coords)
        setError(coords ? null : "El GPS devolvió coordenadas inválidas.")
      },
      (err) => setError(mensajeError(err)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    )

    return () => navigator.geolocation.clearWatch(watchId)
  }, [usarGPS])

  if (usarEjemplo) return { ubicacion: ubicacionDemo, error: null }
  if (sinSoporte) return { ubicacion: null, error: "Tu navegador no soporta geolocalización." }
  return { ubicacion, error }
}
