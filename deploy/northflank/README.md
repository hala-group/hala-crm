# Northflank (free Sandbox)

For trials only: Northflank says the Sandbox is not for production. It allows two services, so the web app and API share one container and the WhatsApp worker uses the other. MongoDB Atlas, Redis and Hostinger media storage stay external.

1. Create a project and a secret group with the production variables: the `.env` values without `NODE_ENV`, `API_PORT`, `WORKER_ID` and `BOOTSTRAP_*`, but keep `BOOTSTRAP_TENANT_SLUG`: sign-in needs it. Restrict it to runtime variables.
2. Create two combined services from this repository. Build context `/`.

| Service | Dockerfile | Public port | Health check |
| --- | --- | --- | --- |
| `web-api` | `/deploy/northflank/Dockerfile.web-api` | 8080, HTTP | HTTP `/api/v1/health` on 8080 |
| `worker` | `/deploy/northflank/Dockerfile.worker` | none | none |

3. Set `CORS_ORIGINS` to the public `https://` address of `web-api`, then restart it.
4. Run one instance of each. Stop any other API or worker that uses the same database and Redis first.

Both processes use about 200 MB idle without a database connection. Watch memory during image, audio and history imports; repeated restarts mean the 512 MB plan is too small.
