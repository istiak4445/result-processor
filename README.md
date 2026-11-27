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

Open Image Maker and use **Import online exam results**. ChemShifu LMS is the default. Connect, optionally filter by course, select an exam, fetch its preview, then load it into the Image Maker table. The import preserves LMS row order, rank, marks and identifiers. Missing values remain blank. Choose Roll, Student ID or Phone for the identifier column. Loading replaces the current Image Maker table.

For server-managed credentials, configure `CHEMSHIFU_COOKIE` (both `admin_manager_session` and `user_session`), `APAR_ADMIN_TOKEN`, and a private `RESULTFLOW_OUTLET_KEY` in Vercel. Enter that connection key in the panel. The key protects access to the server's LMS credentials. Alternatively, paste the LMS token or cookies in the panel. Those fields are held in component memory only. Reconnect after sessions expire.

The two server routes are `/api/chemshifu-outlet` and `/api/apar-outlet`. APAR is scoped to chem27/chem28 courses. Pagination failures and unknown payload formats produce an error before import. Local API testing requires `npx vercel dev`; plain Vite serves only the frontend. The admin endpoints and payload shapes follow `APAR-CHEMSHIFU-OUTLET-HANDOFF.md` and require live credential verification on the target LMS deployment.
