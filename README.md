# ResultFlow

A browser-based student exam result processor with roll normalization, Students/Web Roll matching, optional MCQ and CQ sources, manual corrections, validation, dense ranking, and PDF/XLSX/CSV export.

## Run locally

```bash
npm install
npm run dev
```

## Verify

```bash
npm test
npm run build
```

## Deploy

The project includes `vercel.json` and is ready for Vercel deployment as a Vite application.

## Online results in Image Maker

Open Image Maker and use **Import from your LMS**. ChemShifu LMS is the default. After login the connection loads automatically. Selecting a course, exam or APAR format fetches results and loads the Image Maker table automatically. Changing Roll, Student ID or Phone updates the table immediately. The import preserves LMS row order, rank, marks and identifiers; missing values stay blank. Selection replaces the current Image Maker table. Superseded requests are cancelled and cannot overwrite newer selections. Recent responses stay in tab memory for 30 seconds; server catalogs may be reused for 60 seconds per credential. **Refresh exams & results** bypasses both caches and retains the selected course/exam when available. Known offline exams use the offline submissions endpoint directly.

For server-managed credentials, configure `CHEMSHIFU_COOKIE` (both `admin_manager_session` and `user_session`), `APAR_ADMIN_TOKEN`, a private random `RESULTFLOW_OUTLET_KEY` (session signing secret), and `RESULTFLOW_OUTLET_PASSWORD` in Vercel. Login once per browser with the shared password. A signed HttpOnly, Secure, SameSite cookie remembers login for 180 days, including browser restarts. Logout removes it; changing the password or signing key invalidates existing logins. Secrets are never sent to the frontend or saved in browser storage. Advanced settings allow temporary token/cookie overrides in tab memory. LMS sessions can still expire independently and must then be updated in Vercel. `/api/outlet-auth` handles login, status and logout. The legacy connection-key header remains supported for scripts.

The two server routes are `/api/chemshifu-outlet` and `/api/apar-outlet`. APAR is scoped to chem27/chem28 courses. Pagination failures and unknown payload formats produce an error before import. Local API testing requires `npx vercel dev`; plain Vite serves only the frontend. The admin endpoints and payload shapes follow `APAR-CHEMSHIFU-OUTLET-HANDOFF.md` and require live credential verification on the target LMS deployment.
