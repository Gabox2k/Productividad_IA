const PROMPT_DETECCION = `Inspect the image. Is there a clearly visible pothole in a road used by vehicles?
A pothole is a localized hole or cavity where road surface material is missing. It may contain water if broken road edges are visible.
An intact road, a flat crack, a stain, a shadow, a manhole cover or a puddle alone does not qualify.
Return {"pothole":true} only if the image clearly shows such a hole in the road. For an unrelated scene or unclear evidence, return {"pothole":false}.`

const FORMATO_DETECCION = {
  type: "object",
  properties: { pothole: { type: "boolean" } },
  required: ["pothole"],
  additionalProperties: false,
}

const ATRIBUTOS = {
  size: {
    tiny: { puntos: 0, es: "Diminuto (cabe en la palma de la mano)", corto: "diminuto" },
    small: { puntos: 1, es: "Pequeño (tamaño de un zapato)", corto: "pequeño" },
    medium: { puntos: 2, es: "Mediano (tamaño de una mochila)", corto: "mediano" },
    large: { puntos: 3, es: "Grande (más grande que una mochila)", corto: "grande" },
  },
  depth: {
    "barely visible": { puntos: 0, es: "Apenas visible", corto: "apenas visible" },
    shallow: { puntos: 1, es: "Superficial (menos de 3 cm)", corto: "superficial" },
    moderate: { puntos: 2, es: "Moderada (3 a 8 cm)", corto: "moderada" },
    deep: { puntos: 3, es: "Profunda (más de 8 cm, como un tazón)", corto: "profunda" },
  },
  location: {
    "road edge or shoulder": { puntos: 1, es: "Borde de la vía o banquina", corto: "el borde de la vía" },
    "side lane": { puntos: 2, es: "Carril lateral", corto: "el carril lateral" },
    "center of traffic lane": { puntos: 3, es: "Centro del carril de tránsito", corto: "el centro del carril de tránsito" },
  },
  damage: {
    "isolated small crack": { puntos: 0, corto: "una grieta pequeña aislada" },
    "crumbled edges": { puntos: 1, corto: "bordes desmoronados" },
    "large broken surface area": { puntos: 2, corto: "una superficie grande fracturada" },
  },
}

const FORMATO_DESCRIPCION = {
  type: "object",
  properties: Object.fromEntries(Object.entries(ATRIBUTOS).map(([campo, opciones]) => [
    campo, { type: "string", enum: Object.keys(opciones) },
  ])),
  required: Object.keys(ATRIBUTOS),
  additionalProperties: false,
}

const PROMPT_DESCRIPCION = `Inspect the visible pothole. Return one JSON object with size, depth, location and damage, choosing one exact value per field.
For size, compare to a palm (tiny), shoe (small), backpack (medium) or larger (large).
For depth, use barely visible, shallow (looks less than 3 cm), moderate (3 to 8 cm) or deep (looks over 8 cm).
For location and damage, select the closest visual match from the allowed values.
JSON schema: ${JSON.stringify(FORMATO_DESCRIPCION)}`

function leerRespuesta(texto, formato, mensajeError) {
  let datos
  try {
    datos = JSON.parse(texto)
  } catch {
    throw new Error(mensajeError)
  }

  if (!datos || typeof datos !== "object" || Array.isArray(datos) ||
      Object.keys(datos).length !== formato.required.length) {
    throw new Error(mensajeError)
  }

  for (const campo of formato.required) {
    const regla = formato.properties[campo]
    const valor = datos[campo]
    if (!Object.hasOwn(datos, campo) || typeof valor !== regla.type || (regla.enum && !regla.enum.includes(valor))) {
      throw new Error(mensajeError)
    }
  }
  return datos
}

function calcularPeligro({ size, depth, location, damage }) {
  const tamano = ATRIBUTOS.size[size]
  const profundidad = ATRIBUTOS.depth[depth]
  const ubicacion = ATRIBUTOS.location[location]
  const danio = ATRIBUTOS.damage[damage]
  const puntos = tamano.puntos + profundidad.puntos + ubicacion.puntos + danio.puntos

  // Normalizar a escala 1-10 (máximo posible = 11)
  const nivel = Math.max(1, Math.min(10, Math.round((puntos / 11) * 10)))

  let categoria
  if (nivel <= 3) categoria = "BAJO"
  else if (nivel <= 5) categoria = "MEDIO"
  else if (nivel <= 7) categoria = "ALTO"
  else categoria = "CRÍTICO"

  return { nivel_peligro: nivel, categoria, tamano, profundidad, ubicacion, danio }
}

function construirDescripcion({ tamano, profundidad, ubicacion, danio }) {
  return `Bache de tamaño ${tamano.corto}, con profundidad ${profundidad.corto}, ubicado en ${ubicacion.corto}. Se observa ${danio.corto}.`
}

function mapearRiesgo(nivel) {
  if (nivel <= 3) return "Riesgo mínimo. Puede causar incomodidad al manejar."
  if (nivel <= 5) return "Riesgo moderado. Puede dañar neumáticos o suspensión en vehículos pequeños."
  if (nivel <= 7) return "Riesgo alto. Puede causar daños graves a vehículos y peligro para motos y ciclistas."
  return "Riesgo crítico. Peligro inminente de accidente grave, especialmente para motos."
}

function mapearRecomendacion(nivel) {
  if (nivel <= 3) return "Mantenimiento preventivo. Puede repararse en el próximo plan de obra vial."
  if (nivel <= 5) return "Reparación en los próximos 30 días. Señalizar el área mientras tanto."
  if (nivel <= 7) return "Reparación urgente en menos de 7 días. Señalizar de inmediato."
  return "Reparación inmediata. Señalizar y cerrar el carril hasta reparar."
}

function describirBache(atributos) {
  const { nivel_peligro, categoria, tamano, profundidad, ubicacion, danio } = calcularPeligro(atributos)

  return {
    nivel_peligro,
    categoria,
    dimension_estimada: tamano.es,
    profundidad_estimada: profundidad.es,
    ubicacion_en_via: ubicacion.es,
    descripcion: construirDescripcion({ tamano, profundidad, ubicacion, danio }),
    riesgos: mapearRiesgo(nivel_peligro),
    recomendacion: mapearRecomendacion(nivel_peligro),
  }
}

module.exports = { PROMPT_DETECCION, FORMATO_DETECCION, FORMATO_DESCRIPCION, PROMPT_DESCRIPCION, leerRespuesta, describirBache }
