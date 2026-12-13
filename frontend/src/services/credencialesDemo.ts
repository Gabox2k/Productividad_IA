const ITERACIONES = 600_000

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
}

export function salAleatoria() {
  return base64(crypto.getRandomValues(new Uint8Array(16)))
}

export async function derivarClave(password: string, sal: string) {
  const clave = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", iterations: ITERACIONES,
    salt: Uint8Array.from(atob(sal), c => c.charCodeAt(0)),
  }, clave, 256)
  return base64(new Uint8Array(bits))
}
