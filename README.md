# Analizador de Baches

[![CI](https://github.com/Gabox2k/Productividad_IA/actions/workflows/ci.yml/badge.svg)](https://github.com/Gabox2k/Productividad_IA/actions/workflows/ci.yml)

Sistema web para el reporte ciudadano de baches en la vía pública. El vecino sube una foto o video del bache junto con la dirección (o su ubicación GPS actual); una IA de visión (Ollama + LLaVA) analiza la imagen y estima tamaño, profundidad, ubicación en la calzada y nivel de peligrosidad (1-10). El reporte queda geolocalizado (Nominatim/OpenStreetMap) y visible en un **mapa en vivo** al estilo Waze: cualquier usuario ve su posición GPS moviéndose en tiempo real junto con los baches pendientes cercanos reportados por otros vecinos (actualización por polling), y recibe una alerta al acercarse a uno. Los administradores tienen además una vista de gestión con todos los reportes para marcarlos como reparados — y cuando lo hacen, cualquier vecino puede confirmar o desmentir la reparación; si dice que sigue roto, el reporte vuelve automáticamente a la cola del admin.

## Arquitectura / Stack

- **Backend:** Node.js + Express 5, PostgreSQL (en Docker), JWT para autenticación.
- **Fotos y videos:** Cloudflare R2 (o una carpeta local si R2 no está configurado).
- **Frontend:** React + TypeScript + Vite + Tailwind CSS, React Router, Leaflet/React-Leaflet para el mapa.
- **IA de visión:** [Ollama](https://ollama.com) local (modelo `llava`) para analizar fotos de baches.
- **Geocodificación:** [Nominatim](https://nominatim.openstreetmap.org) (OpenStreetMap), sin necesidad de API key.
- **Procesamiento de video:** [ffmpeg](https://ffmpeg.org) (extracción de frames para análisis de videos).

## Estructura del proyecto

```
backend/
  db/
    database.js        # Conexión a PostgreSQL y esquema (usuarios, reportes_baches, votos_reparacion)
    usuariosRepo.js
    reportesRepo.js
    importar.js        # Carga datos completos en una base vacía (migración y restauración)
  middleware/auth.js    # requireAuth / requireAdmin (JWT)
  routes/
    auth.js             # /api/auth/registro, /login, /me
    baches.js            # /api/baches (crear, mis-reportes, todos, publicos, direccion-actual, :id/reparado, :id/confirmar-reparacion, :id/rechazar-reparacion)
  config/rutas.js       # Carpetas de datos (DATA_DIR, UPLOADS_DIR, TEMP_DIR, BACKUP_DIR)
  services/
    bacheService.js     # Análisis con Ollama/LLaVA + extracción de frames de video
    geoService.js        # Geocodificación (Nominatim) y rutas (OSRM), con caché y 1 consulta/s
    archivosService.js   # Guarda fotos y videos sin metadatos
    almacen.js           # Dónde están las fotos: Cloudflare R2 o una carpeta local
    respaldo.js          # Respaldo diario de la base y las fotos
  scripts/
    crear-admin.js       # Promueve una cuenta existente a rol admin
    respaldar.js         # Respaldo manual
    restaurar.js         # Restaura un respaldo en una base vacía
    migrar-desde-sqlite.js # Pasa la base SQLite anterior y sus fotos a PostgreSQL y R2
    limpiar-metadatos.js # Quita metadatos de archivos guardados antes
  docker-compose.yml     # PostgreSQL 17 en Docker
  server.js

frontend/
  src/
    components/          # Sidebar, mapa, dropzone de fotos, badges, etc.
    context/AuthContext.tsx
    pages/
      Login.tsx, Registro.tsx
      NuevoReporte.tsx    # Formulario de reporte (ciudadano), con botón de geolocalización
      MisReportes.tsx     # Historial y stats (ciudadano)
      MapaEnVivo.tsx      # Mapa en vivo + alerta de proximidad (ciudadano)
      Mapa.tsx            # Mapa + listado + marcar reparado (admin)
    components/ConfirmarReparacion.tsx  # "¿Se reparó?" con confirmar/desmentir
    hooks/useUbicacionEnVivo.ts  # watchPosition del navegador
    utils/distancia.ts           # Distancia haversine entre coordenadas
    services/api.ts        # Cliente HTTP tipado hacia la API
    types/index.ts
  vite.config.ts            # Proxy /api y /archivos-baches hacia el backend en dev
```

## Roles

- **usuario** (ciudadano): reporta baches y consulta su propio historial.
- **admin**: ve todos los reportes en el mapa y puede marcarlos como reparados. No hay ninguna ruta HTTP para autoasignarse el rol admin; se promueve manualmente con `node backend/scripts/crear-admin.js <email>`.

## Requisitos previos

- Node.js 24 (como mínimo 22.13, que trae el SQLite que usa la migración)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), para PostgreSQL
- [Ollama](https://ollama.com) corriendo localmente con el modelo `llava` descargado:
  ```bash
  ollama pull llava
  ollama serve
  ```
- ffmpeg viene incluido con la dependencia `ffmpeg-static` (se usa para los reportes en video). Con `FFMPEG_PATH` en `backend/.env` se puede usar otro ejecutable.

## Instalación y uso en desarrollo

```bash
# Base de datos (una sola vez; después arranca sola con Docker Desktop)
cd backend
docker compose up -d

# Backend (puerto 5000)
npm run instalar   # en vez de npm install: ver abajo
npm start

# Frontend (puerto 5173, con proxy hacia el backend)
cd frontend
npm install
npm run dev
```

Abrí `http://localhost:5173` en el navegador.

Antes de `docker compose up -d` hace falta `backend/.env` con `POSTGRES_PASSWORD` y `DATABASE_URL` (ver «Base de datos»). La primera vez que el servidor se conecta, crea las tablas.

`npm run instalar` instala las dependencias del backend sin correr scripts de instalación y después prepara `ffmpeg-static`, que descarga su ejecutable. `npm test` corre los tests del backend; usan [PGlite](https://pglite.dev) (PostgreSQL en memoria), así que no necesitan Docker.

### Producción con pm2

```bash
cd frontend && npm run build        # el backend sirve este build
cd ../backend && npm run instalar
npm install -g pm2
pm2 start ecosystem.config.cjs      # NODE_ENV=production, una instancia
pm2 save                            # recordar los procesos para el próximo arranque
pm2 logs analizador-baches          # ver el log
```

[backend/ecosystem.config.cjs](backend/ecosystem.config.cjs) reinicia el servidor si se cae o si pasa de 1 GB de memoria. Ante un error no capturado, el servidor lo registra, se apaga en orden (termina los pedidos en curso y cierra la base) y pm2 lo vuelve a levantar. En producción `JWT_SECRET` es obligatoria: sin ella el servidor no arranca. Se corre una sola instancia porque la cola de análisis, los límites de pedidos y la caché viven en el proceso. Si PostgreSQL no responde al arrancar, el servidor avisa y se cierra, y pm2 lo vuelve a intentar. Para que pm2 arranque con Windows hace falta un servicio, por ejemplo con [pm2-installer](https://github.com/jessety/pm2-installer).

`GET /api/salud` responde 200 si el servidor y la base funcionan (y 503 si no), e informa si Ollama tiene el modelo disponible. Sirve para un monitor externo como UptimeRobot.

### Integración continua

Cada push a `main` y cada pull request corren en GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)): los tests del backend y del Worker, el lint y el build del frontend, y `npm audit` de las dependencias de producción. Dependabot ([.github/dependabot.yml](.github/dependabot.yml)) abre pull requests semanales con las actualizaciones de dependencias.

### Configuración (`backend/.env`)

| Variable | Para qué sirve |
|----------|----------------|
| `JWT_SECRET` | Clave para firmar las sesiones. Sin ella se genera una temporal y las sesiones se pierden al reiniciar. |
| `DATABASE_URL` | Dirección de PostgreSQL, por ejemplo `postgres://baches:<clave>@127.0.0.1:5432/baches`. Obligatoria. |
| `POSTGRES_PASSWORD` | Clave de la base que crea `docker-compose.yml`; la misma que va en `DATABASE_URL`. |
| `R2_BUCKET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Bucket de Cloudflare R2 para las fotos y videos. Sin `R2_BUCKET` se guardan en `UPLOADS_DIR`. `R2_ENDPOINT` reemplaza a `R2_ACCOUNT_ID` para otro servicio compatible con S3. |
| `UPLOADS_DIR` | Carpeta de las fotos y videos si no se usa R2 (por defecto `backend/uploads_baches`). |
| `DATA_DIR` | Dónde está la base SQLite anterior (`app.db`), para migrarla (por defecto `backend/data`). |
| `TEMP_DIR` | Subidas en curso mientras se analizan (por defecto, la carpeta temporal del sistema). |
| `BACKUP_DIR` | Si se define, el servidor respalda la base (un JSON con todas las tablas) y las fotos al arrancar y una vez por día, y conserva las últimas 14 copias de la base. Una foto borrada del servidor (por ejemplo, rechazada por la IA) se borra también del respaldo 14 días después. |
| `PORT` | Puerto del servidor (por defecto 5000). |
| `HOST` | Interfaz donde escucha. Con un túnel o proxy en la misma máquina, `127.0.0.1` evita que se entre al puerto sin HTTPS. |
| `OLLAMA_URL` / `OLLAMA_MODEL` | Dónde corre Ollama y qué modelo usa (por defecto `http://localhost:11434` y `llava`). |
| `TRUST_PROXY` | Obligatoria detrás de nginx o Cloudflare, para que los límites de pedidos vean la IP real. |
| `CORS_ORIGIN` | Orígenes que pueden llamar a la API desde otro dominio, separados por coma. |
| `VOTOS_CONFIRMACION` | Votos de vecinos necesarios para confirmar o reabrir una reparación (por defecto 3). |
| `COLA_MAXIMA` | Reportes que pueden esperar el análisis de la IA a la vez (por defecto 200); con la cola llena se pide reintentar más tarde. |
| `NOMINATIM_USER_AGENT` | Identificación del despliegue ante Nominatim. |

**No guardes las fotos en una carpeta sincronizada** (OneDrive, Dropbox, Google Drive) si usás `UPLOADS_DIR`: la sincronización bloquea y copia los archivos mientras se escriben. La base de Docker ya vive fuera de esas carpetas, en un volumen de Docker. Si querés una copia en la nube, apuntá `BACKUP_DIR` a la carpeta sincronizada: los respaldos son archivos terminados y se sincronizan sin problema. `node scripts/respaldar.js` hace un respaldo en el momento.

### Base de datos

PostgreSQL corre en Docker con [backend/docker-compose.yml](backend/docker-compose.yml). En `backend/.env`:

```
POSTGRES_PASSWORD=<una clave larga, solo letras y números>
DATABASE_URL=postgres://baches:<la misma clave>@127.0.0.1:5432/baches
```

Para generar la clave: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Después, desde `backend`: `docker compose up -d`. La base escucha solo en esta PC (`127.0.0.1`) y sus datos quedan en el volumen `datos-postgres`. `docker compose down` la apaga sin borrar nada; `docker compose down -v` **borra la base**.

Para desarrollar sin Docker, `DATABASE_URL=pglite:C:\ruta\a\una\carpeta` usa PGlite, una versión de PostgreSQL que guarda la base en esa carpeta. Sirve para probar, no para producción.

### Fotos en Cloudflare R2

1. En el panel de Cloudflare, **R2 → Create bucket** (por ejemplo `analizador-baches`). No hace falta activar el acceso público: el servidor sirve las fotos en `/archivos-baches/…`, así las de los reportes rechazados nunca quedan expuestas.
2. **R2 → Manage API tokens → Create API token**, con permiso *Object Read & Write* solo para ese bucket.
3. En `backend/.env`:
   ```
   R2_BUCKET=analizador-baches
   R2_ACCOUNT_ID=<el Account ID que muestra R2>
   R2_ACCESS_KEY_ID=<Access Key ID del token>
   R2_SECRET_ACCESS_KEY=<Secret Access Key del token>
   ```

Si falta alguna de las claves, el servidor dice cuál y no arranca.

### Migración desde SQLite

La versión anterior guardaba la base en `DATA_DIR/app.db` y las fotos en `UPLOADS_DIR`. Con PostgreSQL andando, R2 configurado y las dos variables viejas todavía en `backend/.env`, desde `backend`:

```bash
node scripts/limpiar-metadatos.js --aplicar   # opcional: limpia fotos guardadas antes de la limpieza automática
node scripts/migrar-desde-sqlite.js --probar  # revisa todo sin escribir nada
node scripts/migrar-desde-sqlite.js           # sube las fotos a R2 y copia la base
```

`--base <ruta a app.db>` y `--fotos <carpeta>` permiten usar otras rutas, por ejemplo una copia traída de otra PC. La base SQLite no se modifica. PostgreSQL tiene que estar vacía: si algo falla, no queda nada escrito en ella, y al repetir, las fotos ya subidas se saltean. Los id, las contraseñas y las sesiones se conservan, así que nadie tiene que volver a iniciar sesión.

### Restaurar un respaldo

```bash
node scripts/restaurar.js <BACKUP_DIR>/base/app-<fecha>.json --probar
node scripts/restaurar.js <BACKUP_DIR>/base/app-<fecha>.json
```

Carga el respaldo en una base vacía y sube las fotos desde la carpeta `archivos` del mismo respaldo (`--fotos <carpeta>` para usar otra). Para empezar de cero con Docker: `docker compose down -v` y `docker compose up -d`.

### Política de privacidad

La app publica su política en `/privacidad`, con enlaces desde el inicio de sesión, el registro (que pide aceptarla) y el menú. Cada persona puede borrar su cuenta desde «Mi cuenta» (`/cuenta`). Quién responde por los datos y cómo contactarlo se completan al compilar el frontend, en `frontend/.env.production` (y en `frontend/.env.pages` para la demo):

```
VITE_PRIVACIDAD_RESPONSABLE=Nombre de la persona u organización
VITE_PRIVACIDAD_CONTACTO=privacidad@ejemplo.com
```

Sin esas variables la página muestra «pendiente de publicar». Si cambiás qué datos se guardan, a quién se envían o cuánto tiempo se conservan, actualizá `frontend/src/pages/Privacidad.tsx` y su fecha. El texto es una base razonable; conviene que lo revise alguien con conocimientos legales antes de abrir la app al público.

## Build de producción

### Demo para GitHub Pages

En GitHub Pages podés crear una cuenta ciudadana, ubicar el bache en el mapa y tomar una foto con el celular o elegirla de la galería. La cuenta, los reportes y las fotos originales se conservan en ese navegador. Los perfiles y las fotos de ejemplo permiten recorrer el ciclo de reparación con datos simulados.

El análisis de fotos propias usa la dirección pública del Worker en `frontend/.env.pages`. Al enviar el formulario, el navegador manda una copia JPEG reducida de la imagen, sin los metadatos del archivo. Junto con la foto viajan la dirección, la ubicación y el comentario; la cuenta queda en el dispositivo. Si el modelo detecta un bache, el reporte conserva la estimación de peligrosidad y además queda en el buzón del Worker hasta que el servidor local lo copie (ver «Reportes de GitHub Pages en el servidor local»). Si la imagen se rechaza o se agota el cupo, la foto queda en el formulario para volver a intentar. Una compilación con `VITE_ANALISIS_BACHES_URL` vacía guarda las fotos propias con el estado «Sin evaluar».

Para publicar con el análisis habilitado, usá una cuenta de Cloudflare con Workers Free. Desde la raíz del repositorio, en PowerShell:

```powershell
npx wrangler@4 login
npx wrangler@4 deploy --config cloudflare/wrangler.jsonc
# Copiá la URL HTTPS del Worker que devuelve el despliegue y agregá /analizar.
$env:VITE_ANALISIS_BACHES_URL = 'https://analizador-baches-ia.<subdominio>.workers.dev/analizar'
npm --prefix frontend run build:pages
```

El Worker usa Gemma en Workers AI y comparte los criterios de peligrosidad con el servidor local. El cupo gratuito mide procesamiento y se renueva todos los días a las 00:00 UTC (21:00 en Paraguay). [Modelo de visión](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/) · [Cupo de Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/)

#### Reportes de GitHub Pages en el servidor local

El Worker guarda en un Durable Object (`Buzon`) cada reporte de Pages en el que detectó un bache. Al arrancar con `npm start`, el backend revisa ese buzón cada 30 segundos, copia los reportes nuevos a la base con su foto y los borra del buzón. Quedan a nombre de la cuenta «Vecinos (GitHub Pages)», con estado pendiente, y los trabajadores los ven en el mapa como cualquier otro reporte. El buzón acepta hasta 300 reportes sin copiar.

La sincronización usa una clave compartida. Generá una, cargala en el Worker y agregá las dos variables a `backend/.env`:

```powershell
npx wrangler@4 secret put SYNC_TOKEN --config cloudflare/wrangler.jsonc
# backend/.env
# PAGES_BUZON_URL=https://analizador-baches-ia.<subdominio>.workers.dev
# PAGES_SYNC_TOKEN=<la misma clave>
```

Sin esas variables el servidor arranca igual y solo avisa que la sincronización está desactivada.

Desde la raíz del proyecto, `npm --prefix frontend run build:pages` genera el sitio en `frontend/dist-pages/`. Se publica el contenido de esa carpeta en la raíz de la rama que GitHub Pages tiene configurada como fuente (actualmente `gabo`). La navegación usa enlaces con `#` para que funcionen al abrirlos directamente en el celular.

### Aplicación con servidor

```bash
cd frontend
npm run build
```

Esto genera `frontend/dist`, que el propio servidor Express sirve como archivos estáticos (junto con el fallback de rutas para React Router) al correr `npm start` en `backend/`. En producción alcanza con levantar el backend en el puerto 5000.

## API

Todas las rutas autenticadas requieren `Authorization: Bearer <token>` (obtenido en `/api/auth/login`).

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/api/auth/registro` | público | Crear cuenta (rol `usuario` por defecto) |
| POST | `/api/auth/login` | público | Login, devuelve `{ token, usuario }` |
| GET | `/api/auth/me` | autenticado | Datos de la sesión actual |
| DELETE | `/api/auth/cuenta` | autenticado | Borra la cuenta propia (`{ password }` en el cuerpo). Borra los reportes que no llegaron al mapa con sus fotos y los votos; los reportes publicados y las reparaciones quedan a nombre de «Cuenta eliminada», sin comentario. El único administrador no puede borrarse (`409`) |
| POST | `/api/baches` | autenticado | Crear reporte (`multipart/form-data`: `direccion`, `archivo`, opcional `latitud`/`longitud` GPS). Responde `202` al instante, con `analisis_estado: "pendiente"`; la IA lo analiza después |
| GET | `/api/baches/:id` | autor o personal | Un reporte, con `analisis_estado` y `analisis_posicion` en la cola |
| GET | `/api/baches/direccion-actual?lat=&lon=` | autenticado | Reverse-geocoding de coordenadas a una dirección legible |
| GET | `/api/baches/mis-reportes` | autenticado | Reportes propios |
| GET | `/api/baches/publicos` | autenticado | Todos los reportes para el mapa en vivo, sin datos del vecino que los cargó |
| GET | `/api/baches/todos` | admin | Todos los reportes, con datos del usuario |
| PATCH | `/api/baches/:id/reparado` | admin | Marca un reporte como reparado |
| POST | `/api/baches/:id/confirmar-reparacion` | autenticado | Vota «está reparado»; con `VOTOS_CONFIRMACION` votos se cierra la consulta |
| PATCH | `/api/baches/:id/rechazar-reparacion` | autenticado | Vota «sigue roto»; con `VOTOS_CONFIRMACION` votos el reporte vuelve a `pendiente` |

## Notas y limitaciones conocidas

- El análisis con IA va por una cola: el reporte se guarda al instante y la IA lo analiza después, de a uno y por orden de llegada (con Ollama local cada foto tarda alrededor de un minuto y medio). Mientras espera, el reporte solo lo ven su autor (con su lugar en la cola) y nadie más; si la IA no encuentra un bache queda «rechazado» y su foto se borra. Si Ollama no responde, la cola espera y reintenta sin descartar reportes; si un archivo falla 3 veces seguidas, queda como «no se pudo analizar». Al reiniciar el servidor se retoma lo que quedó a medias.

- El análisis de video solo evalúa hasta 3 frames distribuidos, no el video completo.
- La geocodificación usa Nominatim acotado a Paraguay (`countrycodes=py`), pero direcciones muy ambiguas o incompletas pueden ubicarse de forma incorrecta.
- `backend/config/openrouter.js` está sin implementar (posible integración futura como alternativa a Ollama).
- La API de geolocalización del navegador (usada en "Usar mi ubicación actual" y en el Mapa en Vivo) solo funciona en HTTPS o en `localhost`. Para probarla desde un celular en la red local hace falta HTTPS (por ejemplo, un túnel como ngrok) al desplegar.
- La actualización del Mapa en Vivo es por polling cada 18 segundos, no push instantáneo (no hay WebSockets), y eso introduce ese margen de demora entre que alguien reporta y otro usuario lo ve. Para que no pese: si nada cambió, el servidor responde `304` sin consultar la base ni mandar la lista (`ETag` por versión de los datos y por cuenta); el polling se pausa con la pestaña oculta; y las respuestas van comprimidas con gzip.
- Cada reparación se decide por votos de los vecinos: cada cuenta responde una sola vez, y quien hizo la reparación no puede votar la suya. Cuando una opción junta `VOTOS_CONFIRMACION` votos (3 por defecto), «Sí, está reparado» cierra la consulta y «Sigue roto» devuelve el reporte a la cola de pendientes. Si el personal vuelve a repararlo, se abre una votación nueva desde cero. En la demo de GitHub Pages decide una sola respuesta, porque hay una persona por navegador.
- Las fotos y videos se guardan sin metadatos (ubicación GPS de quien sacó la foto, modelo del teléfono, fecha), y las fotos se achican a 1920 px de lado. Para limpiar los archivos guardados antes de este cambio: `node scripts/limpiar-metadatos.js` muestra cuáles tienen metadatos y `node scripts/limpiar-metadatos.js --aplicar` los reescribe.
- Las consultas a Nominatim y OSRM salen de a una por segundo (el límite de esos servidores públicos) y las direcciones ya consultadas se recuerdan 7 días en memoria. Con `NOMINATIM_USER_AGENT` se puede identificar el despliegue real ante Nominatim, como pide su política de uso.

## Licencia

No especificada.
