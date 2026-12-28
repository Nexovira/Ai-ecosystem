# Nexovira

Nexovira brings technology, digital services, learning and online commerce together in one place. This repository contains the web application and its server-side API.

The goal is simple: make it easier for people to discover useful services, learn new skills and access digital products without having to move between disconnected platforms.

**Website:** [nexovira.com.ng](https://nexovira.com.ng)

## What is in this repository

The application is built with React and TypeScript. Vite handles the frontend build, while an Express server provides the server-side API.

The codebase includes the main Nexovira experience and its supporting areas, including:

- Marketplace and product catalogue
- Services and expert directory
- Nexovira Academy and learning content
- Digital products
- Account, profile and authentication flows
- Administrative tools and ecosystem operations

Some areas depend on live configuration and backend data. A feature should not be considered production-ready just because its page or interface exists; its data, permissions and complete user flow also need to be configured and tested.

## Technology

- React 19 and TypeScript
- Vite 8
- Express 4
- Supabase Auth and Postgres
- Supabase Row Level Security (RLS)
- Google Gemini API for AI-powered features
- Bun for dependency management and scripts

## Getting started

You will need a recent version of [Bun](https://bun.sh/) and access to the Nexovira Supabase project.

1. Clone the repository and enter the project directory:

   ```bash
   git clone https://github.com/Nexovira/Ai-ecosystem.git
   cd Ai-ecosystem
   ```

2. Install the dependencies:

   ```bash
   bun install --frozen-lockfile
   ```

3. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

4. Fill in the values required for the services you are working on. Do not commit your `.env` file.

5. Start the application:

   ```bash
   bun run dev
   ```

The development server starts through `server.ts`. Use the address printed in your terminal.

## Environment variables

The names below are used by the application and its integrations. Add only the credentials needed for your local task.

| Variable | Used for |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase URL used by the browser |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Public Supabase key used by the browser |
| `SUPABASE_URL` | Supabase URL used by server-side code |
| `SUPABASE_PUBLISHABLE_KEY` | Public Supabase key for server-side Supabase client setup |
| `SUPABASE_SECRET_KEY` | Server-only Supabase secret key, where required |
| `GEMINI_API_KEY` | Google Gemini API access |
| `PAYSTACK_SECRET_KEY` | Server-side Paystack integration |
| `PAYSTACK_PUBLIC_KEY` | Paystack public key |

The Supabase secret key must stay on the server. Never add it to a variable beginning with `VITE_`, expose it in browser code, or commit it to Git. The public/publishable key is designed for client use; database access must still be protected by RLS and the application's authorization checks.

For deployed environments, configure credentials in the hosting provider's encrypted environment-variable settings. Keep development, preview and production values aligned with the intended Supabase project.

## Useful commands

| Command | What it does |
| --- | --- |
| `bun run dev` | Starts the application and API in development |
| `bun run build` | Builds the frontend for production |
| `bun run start` | Starts the server |
| `bun run preview` | Runs Vite's local preview server |
| `bun run lint` | Runs the TypeScript compiler without emitting files |
| `bun run test` | Runs the repository audit script |

Before opening a pull request, run:

```bash
bun run lint
bun run build
```

If you change authentication, permissions, payments or data access, test the affected user journey as well as the build.

## Supabase and access control

Nexovira uses Supabase for authentication and application data. Database access is protected with Row Level Security policies. Keep authorization decisions on trusted server-side code or in database policies; never rely on a role, email address or permission sent by the browser as proof of access.

The role model and its intended boundaries are documented in [docs/ADMIN_ROLES.md](docs/ADMIN_ROLES.md). Database migrations are kept in the `supabase/migrations` directory, and deployed Edge Function source is kept in `supabase/functions`.

When working on a migration:

1. Read the existing schema and policies before changing them.
2. Add a migration rather than making an undocumented production-only change.
3. Check that each exposed table has appropriate RLS policies.
4. Test both allowed and denied access.
5. Never put a Supabase secret or service-role key in frontend code.

The new Supabase project is intentionally separate from the previous backend. Do not connect this application to an old project or copy legacy production data into it without an approved migration plan.

## Project structure

A few useful locations:

- `src/` — React application, views, components, contexts and client-side libraries
- `api/` — API route entry points
- `server.ts` — Express server and server-side routes
- `supabase/migrations/` — database migrations
- `supabase/functions/` — Supabase Edge Functions
- `docs/` — project and administration notes
- `.env.example` — environment-variable names and local setup template

## Making changes

Please keep changes focused and follow the patterns already used in the relevant part of the application. Avoid adding sample records or fallback content that could appear as real catalogue, financial or customer data.

For data-backed features, make sure errors are visible and useful. A failed save should not look like a successful one, and a missing backend response should not silently turn into fabricated data.

Do not include credentials, customer information, payment details or private production data in commits, screenshots or issue reports.

## Deployment

The project is connected to Vercel. Production deployments are built from the repository's configured production branch. A successful GitHub build does not by itself confirm that a Vercel deployment has completed or that the live site is healthy.

After a deployment, check the Vercel deployment status and test the affected pages and API routes on the live domain. If a deployment is blocked by account limits or configuration, resolve that separately rather than treating an older deployment as the new release.

## Reporting a problem

When reporting a bug, include the page or action involved, what you expected to happen, what happened instead, and any relevant error message. Please remove access tokens, passwords, API keys and personal customer details before sharing logs.

---

Nexovira is an evolving product. The best way to help is to make changes that are clear, secure and maintainable, and to verify the actual experience before calling a task finished.
