import { makeProxy } from './_lib/proxy.js';

// POST /api/analysis  ->  n8n Workflow B (spendwise-analysis)
export default makeProxy({
  webhookPath: 'spendwise-analysis',
  allowedFields: ['email', 'month', 'monthly_income']
});
