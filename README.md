# TaskIT

TaskIT is a service-provider operations app with server-enforced roles, persistent accounts, and shared task records.

## First Run

1. Run `npm run dev` and open `http://localhost:5173`.
2. The first-run screen saves your company name and creates the workspace superuser. Choose a password with at least 12 characters.

For unattended setup, copy `.env.example` to `.env` and set `TASKIT_SUPERUSER_EMAIL` and `TASKIT_SUPERUSER_PASSWORD` before starting the API. The owner is provisioned only when the database has no users. `TASKIT_COMPANY_NAME` can set the initial company name; otherwise enter it in the first-run form.

Only the one-time first-run setup can create a superuser. Existing database records are assigned to the first workspace when the database is migrated. The superuser can create client workspaces in **Settings → Client companies**, assigning each a first company admin. Company users, tasks, customers, inventory, and related records are isolated by workspace.

Each workspace has its own worker registration serial. The superuser can generate the first workspace's serial in **Settings** or generate/rotate any company's serial in **Client companies**. Give a client admin their one-time temporary password and give that company's workers its serial privately. Workers enter the serial on the sign-in page to request an account; that company's admin must approve each request. Rotating a serial invalidates the previous one. Client admins must change their temporary password at first sign-in. Admins can review worker password recovery requests and issue one-time temporary passwords; recipients must replace them at their next sign-in. Superuser recovery is owner-only and is not available through the admin recovery flow. Superuser sessions require password confirmation before accessing workspace controls.

Passwords are stored as scrypt hashes. Login sessions are stored in SQLite and use HTTP-only, same-site cookies. The default database is `data/taskit.sqlite`; this directory is excluded from version control. Set `TASKIT_DATABASE_PATH` to persistent storage for deployments. Set `TASKIT_APP_ORIGIN` to the exact HTTPS application origin and `NODE_ENV=production` to enable secure cookies. Set `TRUST_PROXY=true` only when deployed behind a trusted reverse proxy.

Keep `.env` values and database backups private. Use HTTPS in production and back up the SQLite database regularly.

## Commands

- `npm run dev` starts the API and Vite development server.
- `npm run build` creates the production frontend.
- `npm start` serves the production frontend and API on `PORT` (default `3001`).
- `npm test` runs the unit, security, and API authorization tests using a temporary database.
- `npm run lint` checks the project source.

## Audit Phase 1 Security

API responses are marked `no-store`, the service worker never caches `/api/` responses, cookies are HTTP-only/same-site, and production cookies require HTTPS. Set `TASKIT_APP_ORIGIN` to the exact deployed HTTPS origin and set `TRUST_PROXY=true` only behind a trusted proxy. Keep `.env`, `TASKIT_SUPERUSER_PASSWORD`, database backups, registration serials, SMTP credentials, webhook secrets, and TOTP recovery data private. Rotate secrets if exposure is suspected.
