// Configuración de pm2 para producción.
//   npm install -g pm2
//   pm2 start ecosystem.config.cjs     (desde la carpeta backend)
//   pm2 save                           (para que vuelva a arrancar después de reiniciar)
// Ver estado y logs: pm2 status · pm2 logs analizador-baches
module.exports = {
  apps: [
    {
      name: "analizador-baches",
      script: "server.js",
      cwd: __dirname,
      // Una sola instancia: SQLite, los límites de pedidos y la caché de
      // direcciones viven en este proceso. Para varias instancias primero hay
      // que pasar a PostgreSQL y a un almacén compartido (Redis).
      instances: 1,
      exec_mode: "fork",
      env: {
        NODE_ENV: "production",
      },
      // Si se cae, se levanta de nuevo; si se cae 10 veces seguidas sin
      // llegar a estar estable 30 s, pm2 deja de insistir (algo está mal).
      autorestart: true,
      min_uptime: 30000,
      max_restarts: 10,
      restart_delay: 2000,
      exp_backoff_restart_delay: 200,
      // Si una fuga de memoria lo infla, se reinicia antes de afectar a la PC.
      max_memory_restart: "1G",
      // El servidor avisa cuando ya acepta pedidos y se apaga en orden.
      wait_ready: true,
      listen_timeout: 15000,
      kill_timeout: 12000,
      shutdown_with_message: true,
      // Logs con fecha, en la carpeta de pm2 (~/.pm2/logs).
      time: true,
      merge_logs: true,
    },
  ],
}
