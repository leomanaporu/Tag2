# TaskIT

TaskIT is a service-provider operations app with server-enforced roles, persistent accounts, and shared task records.

## First Run

1. Run `npm run dev` and open `http://localhost:5173`.
2. The first-run screen saves your company name and creates the workspace superuser. Choose a password with at least 12 characters.

For unattended setup, copy `.env.example` to `.env` and set `TASKIT_SUPERUSER_EMAIL` and `TASKIT_SUPERUSER_PASSWORD` before starting the API. The owner is provisioned only when the database has no users. `TASKIT_COMPANY_NAME` can set the initial company name; otherwise enter it in the first-run form.

Only the one-time first-run setup can create a superuser. A superuser creates company admins. Worker account requests require the company serial and remain pending until an admin approves them; there is no unrestricted public registration.

The superuser can generate a company registration serial in **Settings**. Workers enter that serial on the sign-in page to request a worker account; a company admin must approve each request. The serial is stored as a hash and is shown only when generated, so rotate it if it is lost. Admins can review worker/admin password recovery requests and issue one-time temporary passwords; recipients must replace them at their next sign-in. Superuser recovery is owner-only and is not available through the admin recovery flow. Superuser sessions require password confirmation before accessing workspace controls.

Passwords are stored as scrypt hashes. Login sessions are stored in SQLite and use HTTP-only, same-site cookies. The default database is `data/taskit.sqlite`; this directory is excluded from version control. Set `TASKIT_DATABASE_PATH` to persistent storage for deployments. Set `TASKIT_APP_ORIGIN` to the exact HTTPS application origin and `NODE_ENV=production` to enable secure cookies. Set `TRUST_PROXY=true` only when deployed behind a trusted reverse proxy.

Keep `.env` values and database backups private. Use HTTPS in production and back up the SQLite database regularly.

## Commands

- `npm run dev` starts the API and Vite development server.
- `npm run build` creates the production frontend.
- `npm start` serves the production frontend and API on `PORT` (default `3001`).
- `npm test` runs the API authorization integration test using a temporary database.
- `npm run lint` checks the project source.
