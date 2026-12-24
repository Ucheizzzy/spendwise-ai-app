// =========================================================
// SpendWise AI · frontend logic (no secrets in this file)
// =========================================================

// The browser only calls our own Vercel API routes. They forward to n8n
// with the secret header, so no n8n URL or key is ever exposed here.
const CONFIG = {
  TRANSACTION_ENDPOINT: '/api/transaction',
  ANALYSIS_ENDPOINT: '/api/analysis',
  CURRENCY: 'NGN',
  LOCALE: 'en-NG',
  TIMEOUT_MS: 30000
};

const CATEGORIES = {
  Transport: '#6EA8FF',
  Food: '#3DD68C',
  Housing: '#D9B86C',
  Utilities: '#5ED3E0',
  Entertainment: '#C58BFF',
  Education: '#FF9F5A',
  Shopping: '#FF6B81',
  Other: '#8E98AE'
};

const $ = (sel, root = document) => root.querySelector(sel);
const money = new Intl.NumberFormat(CONFIG.LOCALE, { style: 'currency', currency: CONFIG.CURRENCY, maximumFractionDigits: 2 });
const fmt = n => money.format(Number(n) || 0);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- helpers ----------
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseAmount = v => Number(String(v).replace(/[₦,\s]/g, ''));
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => today().slice(0, 7);
const newRequestId = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: ignore */ } }
};

function toast(message, type = 'ok') {
  const t = $('#toast');
  t.textContent = message;
  t.className = `toast show ${type}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3800);
}

function setLoading(btn, on, text) {
  btn.disabled = on;
  btn.classList.toggle('loading', on);
  const label = $('.label', btn);
  if (on) { btn.dataset.label = label.textContent; label.textContent = text || 'Processing...'; }
  else if (btn.dataset.label) label.textContent = btn.dataset.label;
}

function clearErrors(form) {
  form.querySelectorAll('.field').forEach(f => f.classList.remove('invalid'));
  form.querySelectorAll('.err').forEach(e => (e.textContent = ''));
}

function showFieldErrors(form, errors) {
  errors.forEach(({ field, message }) => {
    const err = form.querySelector(`.err[data-for="${field}"]`);
    if (!err) return;
    err.textContent = message;
    err.closest('.field').classList.add('invalid');
  });
  const first = form.querySelector('.field.invalid input, .field.invalid select');
  if (first) first.focus();
}

function showAlert(el, message, kind = 'error') {
  el.textContent = message;
  el.className = kind === 'info' ? 'alert info' : 'alert';
  el.hidden = false;
}

async function postJSON(url, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!data || typeof data !== 'object') {
      return { success: false, message: 'The service returned an unexpected response. Please try again.' };
    }
    if (!res.ok && data.success !== false) data.success = false;
    if (data.success === false && !data.message) data.message = 'Something went wrong. Please try again.';
    return data;
  } catch (err) {
    return {
      success: false,
      network: true,
      message: err.name === 'AbortError'
        ? 'The request took too long. Please check your connection and try again.'
        : 'We could not reach SpendWise. Please check your connection and try again.'
    };
  } finally {
    clearTimeout(timer);
  }
}

function countUp(el, to, { format = fmt, duration = 1100 } = {}) {
  const target = Number(to) || 0;
  if (reduceMotion) { el.textContent = format(target); return; }
  const start = performance.now();
  const step = now => {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 4);
    el.textContent = format(target * eased);
    if (p < 1) requestAnimationFrame(step); else el.textContent = format(target);
  };
  requestAnimationFrame(step);
}

// ---------- shared email ----------
const emailInputs = [$('#tx-email'), $('#an-email')];
const savedEmail = store.get('spendwise_email');
emailInputs.forEach(i => {
  i.value = savedEmail;
  i.addEventListener('change', () => {
    const v = i.value.trim().toLowerCase();
    if (isEmail(v)) { store.set('spendwise_email', v); emailInputs.forEach(o => { if (!o.value) o.value = v; }); }
  });
});

// Live thousands separators in money inputs
document.querySelectorAll('.money input').forEach(inp => {
  inp.addEventListener('input', () => {
    const raw = inp.value.replace(/[^\d.]/g, '');
    const [whole, dec] = raw.split('.');
    const grouped = whole ? Number(whole).toLocaleString('en-NG') : '';
    inp.value = dec !== undefined ? `${grouped}.${dec.slice(0, 2)}` : grouped;
  });
});

// =========================================================
// 1. ADD EXPENSE
// =========================================================
const txForm = $('#expense-form');
const txBtn = $('#tx-submit');
const txAlert = $('#tx-alert');
const txResult = $('#tx-result');
$('#tx-date').value = today();
$('#tx-date').max = today();

// One request ID per expense. A retry of the SAME expense re-uses it, so n8n
// returns the saved record instead of creating a duplicate.
let pendingRequestId = null;
txForm.addEventListener('input', () => { pendingRequestId = null; });

function validateExpense(p) {
  const errors = [];
  if (!isEmail(p.email)) errors.push({ field: 'email', message: 'Enter a valid email address.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) errors.push({ field: 'date', message: 'Choose the date of the expense.' });
  else if (p.date > today()) errors.push({ field: 'date', message: 'The expense date cannot be in the future.' });
  if (p.description.length < 3) errors.push({ field: 'description', message: 'Describe the expense in at least 3 characters.' });
  if (!Number.isFinite(p.amount) || p.amount <= 0) errors.push({ field: 'amount', message: 'The amount must be a number greater than 0.' });
  return errors;
}

txForm.addEventListener('submit', async e => {
  e.preventDefault();
  clearErrors(txForm);
  txAlert.hidden = true;

  const payload = {
    email: $('#tx-email').value.trim().toLowerCase(),
    date: $('#tx-date').value,
    description: $('#tx-description').value.trim(),
    amount: parseAmount($('#tx-amount').value),
    category: $('#tx-category').value || undefined
  };
  const errors = validateExpense(payload);
  if (errors.length) return showFieldErrors(txForm, errors);

  pendingRequestId = pendingRequestId || newRequestId();
  payload.request_id = pendingRequestId;
  store.set('spendwise_email', payload.email);

  setLoading(txBtn, true, payload.category ? 'Saving...' : 'AI is categorising...');
  const data = await postJSON(CONFIG.TRANSACTION_ENDPOINT, payload);
  setLoading(txBtn, false);

  if (!data.success) {
    if (Array.isArray(data.errors) && data.errors.length) showFieldErrors(txForm, data.errors);
    showAlert(txAlert, data.message);
    return;
  }
  pendingRequestId = null;
  renderReceipt(data);
  toast(data.duplicate ? 'Already saved. No duplicate was created.' : 'Expense saved successfully.');
});

function renderReceipt(d) {
  txForm.hidden = true;
  txResult.hidden = false;
  $('#r-title').textContent = d.duplicate ? 'Already saved' : 'Expense saved';
  $('#r-id').textContent = d.transaction_id;
  $('#r-desc').textContent = d.description;
  const chip = $('#r-category');
  chip.textContent = d.category;
  chip.style.setProperty('--c', CATEGORIES[d.category] || CATEGORIES.Other);
  const sourceLabel = { AI: 'AI', Manual: 'Chosen by you', 'AI Fallback': 'Needs review' }[d.category_source] || '';
  $('#r-source').textContent = sourceLabel;
  const conf = Math.max(0, Math.min(100, Number(d.confidence) || 0));
  countUp($('#r-amount'), d.amount);
  countUp($('#r-conf'), conf, { format: n => `${Math.round(n)}%`, duration: 1200 });
  $('#r-meter').style.width = '0';
  requestAnimationFrame(() => requestAnimationFrame(() => { $('#r-meter').style.width = conf + '%'; }));
}

$('#tx-again').addEventListener('click', () => {
  txResult.hidden = true;
  txForm.hidden = false;
  $('#tx-description').value = '';
  $('#tx-amount').value = '';
  $('#tx-category').value = '';
  pendingRequestId = null;
  $('#tx-description').focus();
});

// =========================================================
// 2. ANALYSE + DASHBOARD
// =========================================================
const anForm = $('#analysis-form');
const anBtn = $('#an-submit');
const anAlert = $('#an-alert');
$('#an-month').value = thisMonth();
$('#an-month').max = thisMonth();
const savedIncome = store.get('spendwise_income');
if (savedIncome) $('#an-income').value = Number(savedIncome).toLocaleString('en-NG');

function validateAnalysis(p) {
  const errors = [];
  if (!isEmail(p.email)) errors.push({ field: 'email', message: 'Enter a valid email address.' });
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month)) errors.push({ field: 'month', message: 'Choose a month.' });
  else if (p.month > thisMonth()) errors.push({ field: 'month', message: 'You cannot analyse a future month.' });
  if (!Number.isFinite(p.monthly_income) || p.monthly_income <= 0) errors.push({ field: 'monthly_income', message: 'Monthly income must be greater than 0.' });
  return errors;
}

const dash = {
  placeholder: $('#d-placeholder'),
  skeleton: $('#d-skeleton'),
  content: $('#d-content')
};
function dashState(state) {
  dash.placeholder.hidden = state !== 'placeholder';
  dash.skeleton.hidden = state !== 'loading';
  dash.content.hidden = state !== 'ready';
}

anForm.addEventListener('submit', async e => {
  e.preventDefault();
  clearErrors(anForm);
  anAlert.hidden = true;

  const payload = {
    email: $('#an-email').value.trim().toLowerCase(),
    month: $('#an-month').value,
    monthly_income: parseAmount($('#an-income').value)
  };
  const errors = validateAnalysis(payload);
  if (errors.length) return showFieldErrors(anForm, errors);
  store.set('spendwise_email', payload.email);
  store.set('spendwise_income', String(payload.monthly_income));

  const hadDashboard = !dash.content.hidden;
  setLoading(anBtn, true, 'Analysing your month...');
  dashState('loading');
  $('#dashboard').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });

  const data = await postJSON(CONFIG.ANALYSIS_ENDPOINT, payload);
  setLoading(anBtn, false);

  if (!data.success) {
    dashState(hadDashboard ? 'ready' : 'placeholder');
    if (Array.isArray(data.errors) && data.errors.length) showFieldErrors(anForm, data.errors);
    showAlert(anAlert, data.message);
    $('#analyse').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    toast(data.message, 'bad');
    return;
  }
  renderDashboard(data);
});

function renderDashboard(d) {
  lastDashboard = d;
  dashState('ready');
  const hasData = d.has_data !== false && Number(d.transaction_count) > 0;
  $('#d-title').textContent = d.month_label || d.month;
  $('#d-meta').textContent = d.analysis_id ? `${d.analysis_id}` : '';

  // KPIs (numbers come straight from n8n's Code node, never re-calculated here)
  countUp($('#k-income'), d.monthly_income);
  countUp($('#k-spend'), d.total_spending);
  countUp($('#k-remaining'), d.remaining);
  const pct = Number(d.spending_percentage) || 0;
  countUp($('#k-pct'), pct, { format: n => `${n.toFixed(1)}%` });
  $('#k-count').textContent = `${d.transaction_count || 0} expense${d.transaction_count === 1 ? '' : 's'}`;

  const remCard = $('#k-remaining-card');
  remCard.classList.toggle('negative', d.remaining < 0);
  remCard.classList.toggle('positive', d.remaining >= 0 && hasData);
  $('#k-remaining-sub').textContent = d.remaining < 0 ? 'Spending exceeded income' : 'Left this month';

  const prog = $('#k-progress');
  prog.parentElement.className = 'progress' + (pct > 100 ? ' over' : pct >= 80 ? ' warn' : '');
  prog.style.width = '0';
  requestAnimationFrame(() => requestAnimationFrame(() => { prog.style.width = Math.min(100, pct) + '%'; }));

  // Breakdown
  const breakdown = Array.isArray(d.category_breakdown) && d.category_breakdown.length
    ? d.category_breakdown
    : Object.entries(d.category_totals || {}).map(([category, amount]) => ({
        category, amount, share: d.total_spending ? Number(((amount / d.total_spending) * 100).toFixed(1)) : 0
      }));
  $('.breakdown').hidden = !hasData;
  $('#empty-state').hidden = hasData;
  $('#c-top').textContent = hasData ? `Top: ${d.top_category}` : '';
  countUp($('#donut-total'), d.total_spending);
  renderDonut(hasData ? breakdown : []);
  renderBars(hasData ? breakdown : []);

  // AI summary
  $('#ai-headline').textContent = d.headline || '';
  $('#ai-insights').innerHTML = (d.insights || [])
    .map((t, i) => `<li style="animation-delay:${0.15 + i * 0.12}s">${escapeHtml(t)}</li>`).join('');
  $('#ai-action').textContent = d.suggested_action || '';
  const status = String(d.ai_status || '');
  $('#ai-status').textContent = status === 'AI' ? 'AI verified' : status.startsWith('Fallback') ? 'Safe summary' : status === 'No data' ? 'No data' : '';

  // Transactions (paginated)
  txState.rows = Array.isArray(d.all_transactions) ? d.all_transactions
    : Array.isArray(d.recent_transactions) ? d.recent_transactions : [];
  txState.total = Math.max(Number(d.transaction_count) || 0, txState.rows.length);
  txState.page = 1;
  renderTxPage();
  $('#pdf-btn').hidden = !txState.rows.length;

  toast(hasData ? 'Analysis complete.' : 'No expenses found for this month.', hasData ? 'ok' : 'bad');
}

// ---------- transactions table pagination ----------
const PAGE_SIZE = 8;
const txState = { rows: [], total: 0, page: 1 };

function renderTxPage(scroll = false) {
  const { rows, total } = txState;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  txState.page = Math.min(Math.max(1, txState.page), pages);
  const start = (txState.page - 1) * PAGE_SIZE;
  const slice = rows.slice(start, start + PAGE_SIZE);

  $('#t-meta').textContent = rows.length
    ? `Showing ${start + 1}–${start + slice.length} of ${rows.length}` + (total > rows.length ? ` (${total} recorded)` : '')
    : '';
  $('#t-body').innerHTML = slice.length
    ? slice.map((t, i) => `
      <tr style="animation-delay:${0.04 * i}s">
        <td>${escapeHtml(formatDate(t.date))}</td>
        <td class="desc">${escapeHtml(t.description)}</td>
        <td><span class="chip" style="--c:${CATEGORIES[t.category] || CATEGORIES.Other}">${escapeHtml(t.category)}</span></td>
        <td class="right amount">${escapeHtml(fmt(t.amount))}</td>
        <td class="id">${escapeHtml(t.transaction_id)}</td>
      </tr>`).join('')
    : '<tr class="table-empty"><td colspan="5">No transactions recorded for this month.</td></tr>';

  const pager = $('#t-pager');
  if (pages <= 1) { pager.hidden = true; pager.innerHTML = ''; return; }
  pager.hidden = false;
  const btn = (label, page, { disabled = false, active = false, aria = '' } = {}) =>
    `<button type="button" class="pg${active ? ' active' : ''}" data-page="${page}" ${disabled ? 'disabled' : ''} ${active ? 'aria-current="page"' : ''} ${aria ? `aria-label="${aria}"` : ''}>${label}</button>`;
  const nums = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - txState.page) <= 1) nums.push(btn(n, n, { active: n === txState.page, aria: `Page ${n}` }));
    else if (nums[nums.length - 1] !== '<span class="pg-gap">…</span>') nums.push('<span class="pg-gap">…</span>');
  }
  pager.innerHTML =
    btn('← Prev', txState.page - 1, { disabled: txState.page === 1, aria: 'Previous page' }) +
    `<div class="pg-nums">${nums.join('')}</div>` +
    btn('Next →', txState.page + 1, { disabled: txState.page === pages, aria: 'Next page' });
  if (scroll) $('.table-card').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
}

document.addEventListener('click', e => {
  const b = e.target.closest('#t-pager .pg');
  if (!b || b.disabled) return;
  txState.page = Number(b.dataset.page);
  renderTxPage(true);
});

// ---------- PDF statement (browser "Save as PDF") ----------
let lastDashboard = null;

function buildStatement(d) {
  const rows = txState.rows;
  const generated = new Date().toLocaleString(CONFIG.LOCALE, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const breakdown = Array.isArray(d.category_breakdown) ? d.category_breakdown : [];
  const remainingClass = d.remaining < 0 ? 'neg' : 'pos';
  const missing = (Number(d.transaction_count) || 0) - rows.length;

  return `
    <header class="st-head">
      <div class="st-brand"><img src="/favicon.svg" alt="" width="40" height="40" /><div><strong>SpendWise <em>AI</em></strong><span>Know where your money went.</span></div></div>
      <div class="st-title"><h1>Monthly Spending Statement</h1><p>${escapeHtml(d.month_label || d.month)}</p></div>
    </header>

    <dl class="st-meta">
      <div><dt>Account</dt><dd>${escapeHtml(d.email || $('#an-email').value)}</dd></div>
      <div><dt>Period</dt><dd>${escapeHtml(d.month_label || d.month)}</dd></div>
      <div><dt>Statement ID</dt><dd>${escapeHtml(d.analysis_id || '—')}</dd></div>
      <div><dt>Generated</dt><dd>${escapeHtml(generated)}</dd></div>
    </dl>

    <section class="st-kpis">
      <div><span>Monthly income</span><strong>${escapeHtml(fmt(d.monthly_income))}</strong></div>
      <div><span>Total spending</span><strong>${escapeHtml(fmt(d.total_spending))}</strong><small>${escapeHtml(d.transaction_count)} expense${d.transaction_count === 1 ? '' : 's'}</small></div>
      <div class="${remainingClass}"><span>Remaining</span><strong>${escapeHtml(fmt(d.remaining))}</strong>${d.remaining < 0 ? '<small>Spending exceeded income</small>' : ''}</div>
      <div><span>Income spent</span><strong>${escapeHtml(Number(d.spending_percentage || 0).toFixed(1))}%</strong></div>
    </section>

    <section class="st-grid">
      <div class="st-block">
        <h2>Spending by category</h2>
        <table class="st-cats">
          <thead><tr><th>Category</th><th class="r">Items</th><th class="r">Amount</th><th class="r">Share</th></tr></thead>
          <tbody>${breakdown.map(c => `
            <tr>
              <td><i style="background:${CATEGORIES[c.category] || CATEGORIES.Other}"></i>${escapeHtml(c.category)}</td>
              <td class="r">${escapeHtml(c.count ?? '')}</td>
              <td class="r">${escapeHtml(fmt(c.amount))}</td>
              <td class="r"><span class="st-bar"><b style="width:${Math.min(100, Number(c.share) || 0)}%;background:${CATEGORIES[c.category] || CATEGORIES.Other}"></b></span>${escapeHtml(c.share)}%</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="st-block st-ai">
        <h2>AI summary</h2>
        <p class="st-headline">${escapeHtml(d.headline || '')}</p>
        <ul>${(d.insights || []).map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>
        <p class="st-action"><b>Suggested next step:</b> ${escapeHtml(d.suggested_action || '')}</p>
        <p class="st-note">Budgeting observations only. Not investment, tax, credit or debt advice.</p>
      </div>
    </section>

    <section class="st-block">
      <h2>Transactions</h2>
      <table class="st-tx">
        <thead><tr><th>#</th><th>Date</th><th>Description</th><th>Category</th><th class="r">Amount</th><th>Transaction ID</th></tr></thead>
        <tbody>${rows.map((t, i) => `
          <tr>
            <td>${i + 1}</td>
            <td>${escapeHtml(formatDate(t.date))}</td>
            <td>${escapeHtml(t.description)}</td>
            <td>${escapeHtml(t.category)}</td>
            <td class="r">${escapeHtml(fmt(t.amount))}</td>
            <td class="mono">${escapeHtml(t.transaction_id)}</td>
          </tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="4">Total spending (${escapeHtml(d.transaction_count)} expenses)</td><td class="r">${escapeHtml(fmt(d.total_spending))}</td><td></td></tr></tfoot>
      </table>
      ${missing > 0 ? `<p class="st-note">Showing ${rows.length} of ${escapeHtml(d.transaction_count)} transactions. Update the analysis workflow to include all transactions.</p>` : ''}
    </section>

    <footer class="st-foot">
      <span>All totals are calculated by SpendWise AI from your recorded transactions. The AI summary explains these totals and does not change them.</span>
      <span>SpendWise AI · ${escapeHtml(generated)}</span>
    </footer>`;
}

function downloadStatement() {
  if (!lastDashboard || !txState.rows.length) return;
  $('#statement').innerHTML = buildStatement(lastDashboard);
  const prevTitle = document.title;
  const who = String(lastDashboard.email || 'user').split('@')[0].replace(/[^\w-]/g, '');
  document.title = `SpendWise_Statement_${lastDashboard.month || ''}_${who}`; // browsers use the title as the PDF file name
  const restore = () => { document.title = prevTitle; window.removeEventListener('afterprint', restore); };
  window.addEventListener('afterprint', restore);
  // let the logo and layout settle before opening the print dialog
  setTimeout(() => window.print(), 150);
  toast('Choose "Save as PDF" as the destination, then click Save.');
}

document.addEventListener('click', e => { if (e.target.closest('#pdf-btn')) downloadStatement(); });

function formatDate(iso) {
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  return isNaN(d) ? iso : d.toLocaleDateString(CONFIG.LOCALE, { day: '2-digit', month: 'short', year: 'numeric' });
}

function renderDonut(items) {
  const svg = $('#donut');
  svg.querySelectorAll('.seg').forEach(s => s.remove());
  const r = 78;
  const C = 2 * Math.PI * r;
  const gap = items.length > 1 ? 3 : 0;
  let offset = 0;
  items.forEach((it, i) => {
    const len = Math.max(0, (Number(it.share) / 100) * C - gap);
    const seg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    seg.setAttribute('class', 'seg');
    seg.setAttribute('cx', 100); seg.setAttribute('cy', 100); seg.setAttribute('r', r);
    seg.setAttribute('stroke', CATEGORIES[it.category] || CATEGORIES.Other);
    seg.setAttribute('stroke-dasharray', `${len} ${C}`);
    seg.setAttribute('stroke-dashoffset', len);
    seg.setAttribute('transform', `rotate(${(offset / C) * 360} 100 100)`);
    seg.style.transitionDelay = `${i * 0.12}s`;
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${it.category}: ${fmt(it.amount)} (${it.share}%)`;
    seg.appendChild(title);
    svg.appendChild(seg);
    requestAnimationFrame(() => requestAnimationFrame(() => seg.setAttribute('stroke-dashoffset', 0)));
    offset += (Number(it.share) / 100) * C;
  });
}

function renderBars(items) {
  const max = Math.max(...items.map(i => Number(i.amount) || 0), 1);
  $('#bars').innerHTML = items.map((it, i) => `
    <li style="--c:${CATEGORIES[it.category] || CATEGORIES.Other}; animation-delay:${i * 0.08}s">
      <div class="bar-top">
        <span><i></i>${escapeHtml(it.category)}<small>${escapeHtml(it.share)}%</small></span>
        <span class="num">${escapeHtml(fmt(it.amount))}</span>
      </div>
      <div class="bar"><span data-w="${((Number(it.amount) || 0) / max) * 100}"></span></div>
    </li>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.querySelectorAll('#bars .bar span').forEach((s, i) => {
      s.style.transitionDelay = `${0.2 + i * 0.08}s`;
      s.style.width = s.dataset.w + '%';
    });
  }));
}

// =========================================================
// Reveal-on-scroll animation
// =========================================================
const io = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
    }), { threshold: 0.12 })
  : null;
document.querySelectorAll('.reveal').forEach(el => (io ? io.observe(el) : el.classList.add('in')));
dashState('placeholder');
