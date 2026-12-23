# SpendWise AI

> **Know where your money went. Understand what to do next.**

SpendWise AI is a personal expense tracker. You record an expense in seconds, AI puts it in the right category, and you get a monthly dashboard with totals calculated precisely in code and explained in plain language by AI.

**Live demo:** https://YOUR-PROJECT.vercel.app
**Built for:** 10Alytics Business AI Automation, Final Capstone (Product 3)
**Author:** Chidinma Odili

---

## The problem

Many young professionals and students in Nigeria know their income but not where it goes. Bank alerts are scattered, spreadsheets get abandoned, and generic budgeting apps don't explain anything. SpendWise makes recording an expense effortless and turns a month of spending into three clear sentences and one next step.

## Features

- **Add an expense**: email, date, description, amount and an optional category.
- **AI categorisation**: AI picks one of 8 fixed categories and gives a confidence score. If the AI's reply is invalid or the AI is unavailable, the expense is saved safely as *Other*.
- **Monthly analysis**: income, total spending, remaining balance, % of income spent, category totals and recent transactions.
- **AI explanation**: a headline, insights and a suggested action. Every number the AI writes is checked against the calculated numbers. If any number doesn't match, a safe summary built from the real figures is shown instead.
- **Production safeguards**:
  - server-side and client-side validation
  - duplicate protection with a request ID
  - secret-header webhooks
  - Vercel API proxy (no secrets in the browser)
  - rate limiting
  - retries
  - error alert workflow
  - an audit log of every analysis
- **Premium UI**:
  - animated, responsive dark fintech design
  - loading skeletons
  - empty, error and validation states
  - NGN currency formatting

## Architecture

![Architecture](docs/SpendWise_Architecture.png)

```
Browser (Vite)  →  Vercel /api/* (adds secret)  →  n8n webhooks  ⇄  Airtable + Groq AI
```

| Layer | Technology |
|---|---|
| Frontend | Vite (vanilla JS), one `index.html`, CSS animations |
| API proxy | Vercel Serverless Functions (`/api/transaction`, `/api/analysis`) |
| Automation | n8n: A. Add Transaction · B. Analyse Monthly Spending · C. Error Alerts |
| Database | Airtable: `Transactions`, `Analysis Logs` |
| AI | Groq `openai/gpt-oss-120b` via n8n Basic LLM Chain |

## Project structure

```
index.html            Single page (Add Expense, Result, Analyse, Dashboard)
src/main.js           Frontend logic (CONFIG, validation, rendering, animations)
src/style.css         Design system and animations
public/favicon.svg    Logo
api/transaction.js    Vercel function → n8n Workflow A
api/analysis.js       Vercel function → n8n Workflow B
api/_lib/proxy.js     Shared proxy (secret header, timeout, rate limit, errors)
vercel.json           Build settings + security headers
.env.example          Environment variable names (no real values)
```

## Run locally

```bash
npm install
npm i -g vercel        # once
vercel dev             # runs the site AND the /api functions on http://localhost:3000
```

Create `.env.local` from `.env.example` first. `npm run dev` runs only the page; the `/api` routes need `vercel dev`.

## Environment variables (Vercel → Settings → Environment Variables)

| Name | Example | Purpose |
|---|---|---|
| `N8N_BASE_URL` | `https://your-n8n-domain` | n8n address (no trailing slash) |
| `N8N_WEBHOOK_SECRET` | long random string | Must equal the n8n Header Auth value for `x-spendwise-key` |

## API

**POST `/api/transaction`**

```json
{ "email": "ada@example.com", "date": "2026-10-02", "description": "Uber to the office", "amount": 12500, "request_id": "uuid" }
```

Response:

```json
{ "success": true, "transaction_id": "TXN-20261002-101530-4821", "category": "Transport", "confidence": 96, "amount": 12500, "message": "Expense saved." }
```

**POST `/api/analysis`**

```json
{ "email": "ada@example.com", "month": "2026-10", "monthly_income": 500000 }
```

Response: `success`, `monthly_income`, `total_spending`, `remaining`, `spending_percentage`, `category_breakdown[]`, `recent_transactions[]`, `headline`, `insights[]`, `suggested_action`, `analysis_id`.

**Errors** are always JSON in this shape: `{ "success": false, "message": "...", "errors": [{ "field": "amount", "message": "..." }] }`, returned with HTTP status 400, 429, 502 or 504.

## Test results

| # | Test | Expected | Result |
|---|---|---|---|
| 1 | "Uber to the office", ₦12,500 | Category Transport | ✅ |
| 2 | "Miscellaneous payment" | Category Other | ✅ |
| 3 | Amount 0 / -1000 | Rejected with a clear message | ✅ |
| 4 | Same expense submitted twice | One record only (duplicate: true) | ✅ |
| 5 | Month with no expenses | Zero totals and an empty state, AI skipped | ✅ |
| 6 | Income ₦100,000, spending ₦150,000 | Remaining -₦50,000, unchanged by AI | ✅ |
| 7 | AI summary | Uses only the calculated numbers | ✅ |

*(Replace these with your own results and screenshots.)*

## Responsible AI

- AI never calculates money; totals come from a deterministic Code node.
- AI output must be valid JSON in a fixed shape and is validated. Anything else uses a safe fallback.
- Prompts treat user text as data and forbid investment, tax, credit or debt advice.
- No secrets in the browser or the Git repository.

## Stretch goals (next)

- Monthly budget targets per category
- Recurring expense detection
- Downloadable monthly PDF report
- Multi-month trend comparison
