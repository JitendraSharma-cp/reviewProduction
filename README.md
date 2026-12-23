# Feedback & Escalation Platform

Production, multi-tenant version of the CreatPix feedback demo. The original demo lives untouched in `../projectGoogleReview`.

- `plan/`: decisions, architecture, data model, roadmap, risks. Start at `plan/README.md`.
- Stack: Next.js, TypeScript, Tailwind, Zod, Drizzle, PostgreSQL (Neon for the free build). Hosting and job engine are
  described in `plan/02-architecture.md`.

## Run it

```
npm install
copy .env.example .env      # then fill in the two Neon connection strings
npm run db:check            # read-only: connects and reports the role
npm run dev                 # http://localhost:3000, health check at /api/health
```

| Command | What it does |
|---|---|
| `npm run lint` / `typecheck` / `test` / `build` | The same four checks CI runs |
| `npm run db:generate` | Writes a migration from `lib/db/schema.ts` |
| `npm run db:migrate` | Applies migrations as the table owner |
| `npm run db:setup-app-role` | Gives `app_user` a login and saves `APP_DATABASE_URL` to `.env` |
| `npm run tenant:create -- --name "..." [--save-dev]` | Creates a tenant with its four default sources (webhook, quick add, file import, QR form), sending OFF |
| `npm run tenants:ensure-sources [-- --tenant <id>]` | Adds any default source a tenant is missing |
| `npm run tenant:whatsapp -- --tenant <id> --mode shared\|own\|disabled ...` | Sets how a tenant sends (own-number tokens come from `TENANT_WA_TOKEN`, are encrypted, never shown) |
| `npm run tenant:sending -- --tenant <id> --on [--release]` | Turns sending on (and releases held requests) or `--off` |
| `npm run tenant:settings -- --tenant <id> [--place-id ...] [--owner-phone ...] [--delay-minutes N]` | Sets the Google Place ID, the owner's alert number and the send delay |
| `npm run fake-pms [-- --base URL --phone N]` | Sends sample events to the webhook and checks the answers |

The app never connects as the table owner: Neon's owner role bypasses row-level security. See `plan/03-data-model.md`.
