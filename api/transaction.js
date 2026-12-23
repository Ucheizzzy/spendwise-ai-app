import { makeProxy } from './_lib/proxy.js';

// POST /api/transaction  ->  n8n Workflow A (spendwise-transaction)
export default makeProxy({
  webhookPath: 'spendwise-transaction',
  allowedFields: ['email', 'date', 'description', 'amount', 'category', 'request_id']
});
