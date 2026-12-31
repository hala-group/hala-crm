module.exports = {
  apps: [
    {
      name: 'hala-crm-api',
      script: 'dist/main.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3100,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 3100,
      },
    },
    {
      // The WhatsApp engine. It holds the connections, so it must always run, with the same file storage as the API.
      name: 'hala-crm-whatsapp',
      script: 'dist/worker.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      // Time to finish the message being sent and to release the numbers.
      kill_timeout: 15000,
      env: {
        NODE_ENV: 'production',
      },
      env_production: {
        NODE_ENV: 'production',
      },
    },
  ],
};
