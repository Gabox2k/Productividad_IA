import { useEffect, useState, type ReactNode } from "react"
import { api, borrarToken, guardarToken, obtenerToken, SESION_INVALIDA, TOKEN_KEY } from "../services/api"
import { esDemo, perfiles } from "../services/demo"
import type { Rol, Usuario } from "../types"
import { AuthContext } from "./auth"

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [cargando, setCargando] = useState(() => Boolean(obtenerToken()))
  const [avisoSesion, setAvisoSesion] = useState<string | null>(null)

  useEffect(() => {
    let activo = true
    function sesionInvalida(evento: Event) {
      setAvisoSesion((evento as CustomEvent<string>).detail)
      setUsuario(null)
      setCargando(false)
    }
    async function cargarUsuario(token: string) {
      try {
        const actual = await api.me()
        if (activo && token === obtenerToken()) setUsuario(actual)
      } catch {
        if (activo && token === obtenerToken()) {
          borrarToken()
          setUsuario(null)
        }
      } finally {
        if (activo && (token === obtenerToken() || !obtenerToken())) setCargando(false)
      }
    }
    function cambioEnOtraPestana(evento: StorageEvent) {
      if (evento.key !== TOKEN_KEY && evento.key !== null) return
      const token = obtenerToken()
      setUsuario(null)
      setCargando(Boolean(token))
      if (token) void cargarUsuario(token)
    }
    window.addEventListener(SESION_INVALIDA, sesionInvalida)
    window.addEventListener("storage", cambioEnOtraPestana)
    const token = obtenerToken()
    if (token) void cargarUsuario(token)
    return () => {
      activo = false
      window.removeEventListener(SESION_INVALIDA, sesionInvalida)
      window.removeEventListener("storage", cambioEnOtraPestana)
    }
  }, [])

  async function login(email: string, password: string) {
    const { token, usuario: usuarioLogueado } = await api.login(email, password)
    guardarToken(token)
    setAvisoSesion(null)
    setUsuario(usuarioLogueado)
    setCargando(false)
    return usuarioLogueado
  }

  function entrarDemo(rol: Rol) {
    if (!esDemo) return
    guardarToken(rol)
    setAvisoSesion(null)
    setUsuario(perfiles[rol])
    setCargando(false)
  }

  async function registro(nombre: string, email: string, password: string) {
    await api.registro(nombre, email, password)
  }

  function logout() {
    borrarToken()
    setAvisoSesion(null)
    setUsuario(null)
  }

  async function borrarCuenta(password: string) {
    await api.borrarCuenta(password)
    logout()
    setAvisoSesion("Tu cuenta se borró. Gracias por ayudar a reportar baches.")
  }

  return (
    <AuthContext value={{ usuario, cargando, avisoSesion, login, entrarDemo, registro, logout, borrarCuenta }}>
      {children}
    </AuthContext>
  )
}
