# KEPwise

SaaS for KEP subcontractor operations — Phase 1: Foundation + Fleet module.

**Stack:** Next.js 16, React, Tailwind CSS, Supabase (Frankfurt), Vercel.

## Quick start (local)

### Prerequisites

- Node.js 20+
- Docker (for local Supabase)

### 1. Install dependencies

```bash
npm install
```

### 2. Start Supabase locally

```bash
npx supabase start
```

Copy the printed `API URL`, `anon key`, and `service_role key` into `.env.local`:

```bash
cp .env.example .env.local
```

### 3. Apply migrations

```bash
npx supabase db reset
```

### 4. Seed pilot data

```bash
npm run seed
```

Creates organization **KEP Pilot**, 35 vehicles, 15 drivers, and test users:

| Email | Password | Role |
|-------|----------|------|
| admin@kepwise.local | kepwise-demo | Admin |
| petru@kepwise.local | kepwise-demo | Operations |
| ciprian@kepwise.local | kepwise-demo | Fleet |

### 5. Run dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Production (Frankfurt)

1. Create a Supabase project in **eu-central-1**
2. Link: `npx supabase link --project-ref <ref>`
3. Push migrations: `npx supabase db push`
4. Deploy Edge Function: `npx supabase functions deploy resolve-postal-zone`
5. Set env vars on Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only, for seed/admin scripts)

## Module 1 — Fleet

- CRUD vehicles with Auftraggeber fields (client tour number), equipment, warranty
- RAG service health (green / yellow / red)
- Postal code → geo zone (Edge Function + Nominatim cache)
- Archive vehicle + one-click replacement suggestion
- In-app service notifications (2000 km threshold)
- Team module access toggles (admin)

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Next.js dev server |
| `npm run build` | Production build |
| `npm run seed` | Seed pilot data (local) |
| `npx supabase db reset` | Reset DB + run migrations |

## Project structure

```
src/
  app/              # Routes (fleet, employees, settings, login)
  components/       # UI, fleet, layout, team
  lib/              # Supabase, auth, actions, i18n, fleet logic
  types/            # TypeScript types
supabase/
  migrations/       # SQL schema
  functions/        # Edge functions
scripts/
  seed-pilot.ts     # Dev seed script
```
