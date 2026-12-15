# ShoesApp

Expo Go mobile storefront, Node.js/TypeScript API and admin portal, and MySQL catalog. The active database schema and seed are in **one file:** [`server/database.sql`](server/database.sql). PHP is not needed; the old PHP source is preserved in `legacy/` for reference only.

## Requirements

- Node.js 22.13+ (22.x), 24.3+ (24.x), or 26+, plus npm, as required by Expo SDK 58
- MySQL 8 or MariaDB, running locally or on a reachable host
- Expo Go on a phone on the same network as the API computer, or an emulator

## First run from a fresh clone

1. Run `npm ci` at the repository root. This installs both the Expo app and the Node API from one lockfile.
2. Put the supplied **single** `.env` at the repository root. To create your own, copy `.env.example` to `.env` and fill in:
   - `EXPO_PUBLIC_API_URL`: `http://<computer-LAN-IP>:3000/` for a physical phone. Do not use `localhost` on the phone.
   - `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`: credentials for a running MySQL server. For the first import, the account needs `CREATE DATABASE` (if absent), `CREATE`, `ALTER`, and `REFERENCES` rights on that database.
   - `JWT_SECRET`: a fresh random value of at least 32 characters. Keep all secrets out of Git.
3. Run `npm run db:setup`. It creates the database if needed and imports the catalog. On an existing database it adds `role`, `session_version`, and `is_active` to `users` when missing, preserving existing customer rows. If other required tables are missing, it stops for inspection.
4. Start the API with `npm run server:dev`. On the same computer, open `http://localhost:3000/admin`. If there is no administrator yet, the one-time setup form creates the first account in `users` with `role='admin'`. The form is restricted to local requests and closes after the first admin is created.
5. Start Expo with `npm start`, then scan its QR code in Expo Go. The admin and customer accounts use the same sign-in screen. Additional admins and password changes are managed in the portal's **Administrators** section.

On Windows PowerShell, use `npm.cmd` if `npm` is blocked by the PowerShell script policy.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run db:setup` | Set up a fresh database or check an existing one |
| `npm run server:dev` | Run the API on port 3000 with live reload |
| `npm start` | Start Expo for Expo Go |
| `npm run server:build` | Type-check and compile the API |
| `npm run server:test` | Run API tests |
| `npm run image:model` | Download the local photo search model once |
| `npm run image:smoke` | Try photo search against a catalog image with the API running |
| `npm run image:evaluate` | Check catalog photo retrieval accuracy with the API running |

## Data and project layout

- `Components/`: Expo screens and client code.
- `server/src/`: Node API; its `.php` route names are compatibility URLs served by Express, not PHP files.
- `server/public/`: admin portal served at `/admin`.
- `server/catalog-images/`: product photos included in Git and served at `/images`.
- `server/database.sql`: fresh schema plus catalog seed. It does not contain customer accounts, orders, or admin credentials.
- `server/uploads/`: runtime avatar and admin-uploaded product photos. This folder is ignored by Git and needs separate backup when migrating an existing installation.
- `legacy/`: archived PHP source and the old individual SQL files. Nothing at runtime reads this directory.

Native Google and Facebook login require provider credentials and a development build; see [social login setup](docs/social-login.md). Online payment is not connected. See [server/README.md](server/README.md) for API and storage details.

Photo search works with a free local image model after `npm run image:model`. A server-side Groq key can optionally improve color and style matching. See [photo search setup](docs/image-search.md).
