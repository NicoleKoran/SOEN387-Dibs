// Dibs web app for residents, front-desk staff and managers.
// A plain browser script with no libraries and no build step.
//
// It is an ordinary client of the public API: it signs in with
// POST /auth/token and sends the token as "Authorization: Bearer ..." on every
// call. Every rule (who may claim, stock counts, pickup codes, loan limits) is
// enforced by the server; this page only shows what the server answers.
//
// Server text is always inserted with textContent, never innerHTML, so an
// item name can't inject markup into the page.
'use strict';

const STORAGE_KEY = 'dibs.session';

const state = {
  token: null,
  user: null, // { id, role, buildingId, email } read from the token, for display only
  view: null,
  items: [],
  loans: [],
  deskLoans: [],
  notices: [],
  allLoans: [],
};

const TABS = {
  resident: [
    ['borrow', 'Borrow'],
    ['mine', 'My loans'],
  ],
  staff: [
    ['desk', 'Front desk'],
    ['borrow', 'Borrow'],
    ['mine', 'My loans'],
    ['all', 'All loans'],
  ],
  manager: [
    ['items', 'Items'],
    ['all', 'All loans'],
    ['borrow', 'Borrow'],
    ['mine', 'My loans'],
  ],
};

const ROLE_NAMES = { resident: 'Resident', staff: 'Front desk', manager: 'Manager' };
const STATUS_NAMES = {
  held: 'Waiting for pickup',
  checked_out: 'Checked out',
  returned: 'Returned',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

const CONDITION_NAMES = { good: 'Good', worn: 'Worn', damaged: 'Damaged' };

const $ = (id) => document.getElementById(id);

// ---------- DOM helpers ----------

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'text') node.textContent = value;
    else if (name === 'onClick') node.addEventListener('click', value);
    else if (name === 'onSubmit') node.addEventListener('submit', value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function empty(message) {
  return el('div', { class: 'empty', text: message });
}

let toastTimer;
function toast(message, bad = false) {
  const box = $('toast');
  box.textContent = message;
  box.className = bad ? 'toast bad' : 'toast';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 4000);
}

// ---------- Time formatting ----------

function time(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function dateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `Today ${time(iso)}`
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function minutesLeft(iso) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 60000);
}

function inWords(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// ---------- API ----------

class ApiError extends Error {
  constructor(status, problem) {
    super((problem && problem.detail) || (problem && problem.title) || `Error ${status}`);
    this.status = status;
    this.type = problem && problem.type;
  }
}

// Plain-language messages for the error codes in openapi/dibs.yaml.
const FRIENDLY = {
  'none-available': 'Sorry, none are free right now. Try again later.',
  'loan-limit': 'You already have the most loans allowed. Return something first.',
  overdue: 'You have an overdue loan. Please return it before borrowing again.',
  'not-eligible': 'Your account type cannot borrow this item.',
  'bad-pickup-code': 'That pickup code is not right. Ask the resident to check it.',
  forbidden: 'Your account is not allowed to do that.',
  'duplicate-item': 'An item with that name already exists.',
};

function message(err) {
  if (!(err instanceof ApiError)) return 'Could not reach Dibs. Check your connection.';
  return FRIENDLY[err.type] || err.message;
}

async function api(method, path, { body, headers = {}, auth = true } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (auth && state.token) h.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401 && auth) {
    signOut();
    toast('Your session ended. Please sign in again.', true);
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

function newKey() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

// ---------- Session ----------

function readClaims(token) {
  const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(payload));
}

function startSession(token, email) {
  const claims = readClaims(token);
  state.token = token;
  state.user = { id: claims.sub, role: claims.role, buildingId: claims.building, email };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token, email, exp: claims.exp }));
  } catch {
    // Private mode: the session just won't survive a reload.
  }
  $('who').textContent = `${email} · ${ROLE_NAMES[state.user.role] || state.user.role}`;
  $('account').hidden = false;
  renderTabs();
  show(TABS[state.user.role][0][0]);
}

function restoreSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && saved.exp * 1000 > Date.now()) {
      startSession(saved.token, saved.email);
      return true;
    }
  } catch {
    // Ignore a damaged or unavailable store.
  }
  return false;
}

function signOut() {
  state.token = null;
  state.user = null;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  $('account').hidden = true;
  $('tabs').hidden = true;
  show('signin');
}

$('signin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;
  const error = $('signin-error');
  error.hidden = true;
  if (!email || !password) {
    error.textContent = 'Enter your email and password.';
    error.hidden = false;
    return;
  }
  try {
    const data = await api('POST', '/auth/token', { body: { email, password }, auth: false });
    $('password').value = '';
    startSession(data.accessToken, email);
  } catch (err) {
    error.textContent =
      err instanceof ApiError && err.status === 401
        ? 'Email or password is incorrect.'
        : message(err);
    error.hidden = false;
  }
});

$('sign-out').addEventListener('click', signOut);

// ---------- Navigation ----------

function renderTabs() {
  const nav = $('tabs');
  nav.replaceChildren(
    ...TABS[state.user.role].map(([id, label]) =>
      el('button', { type: 'button', 'data-view': id, text: label, onClick: () => show(id) }),
    ),
  );
  nav.hidden = false;
}

const LOADERS = {
  borrow: loadItems,
  mine: loadMine,
  desk: loadDesk,
  items: loadItems,
  all: loadAll,
};

function show(view) {
  state.view = view;
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== `view-${view}`));
  document.querySelectorAll('#tabs button').forEach((b) => {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (LOADERS[view]) LOADERS[view]();
}

// ---------- Borrow ----------

async function loadItems() {
  try {
    const data = await api('GET', '/items');
    state.items = data.items;
    renderItems();
    renderItemsTable();
  } catch (err) {
    if (state.token) toast(message(err), true);
  }
}

function renderItems() {
  const query = $('item-search').value.trim().toLowerCase();
  const items = state.items.filter((item) => item.name.toLowerCase().includes(query));
  const grid = $('item-grid');
  if (items.length === 0) {
    grid.replaceChildren(empty(query ? 'No items match your search.' : 'No items to borrow yet.'));
    return;
  }
  grid.replaceChildren(...items.map(itemCard));
}

function itemCard(item) {
  const eligible = item.eligibleRoles.includes(state.user.role);
  const free = item.available;
  const button = el('button', {
    type: 'button',
    class: 'primary',
    text: !eligible ? 'Not for your account' : free > 0 ? 'Claim' : 'None free',
    disabled: !eligible || free === 0,
  });
  button.addEventListener('click', () => claim(item, button));

  return el('article', { class: 'card item' }, [
    el('h3', { text: item.name }),
    item.description ? el('p', { text: item.description }) : null,
    el('div', { class: 'meta' }, [
      el('span', { text: `Keep for ${inWords(item.loanHours * 60)}` }),
    ]),
    el('div', { class: 'spacer' }),
    el('div', {
      class: `stock ${free > 0 ? 'some' : 'none'}`,
      text: `${free} of ${item.count} free`,
    }),
    button,
  ]);
}

async function claim(item, button) {
  button.disabled = true;
  button.textContent = 'Claiming…';
  try {
    // One key per tap: if the network drops and we retry, the server replays
    // the first loan instead of creating a second one.
    await api('POST', '/loans', {
      body: { itemTypeId: item.id },
      headers: { 'Idempotency-Key': newKey() },
    });
    toast(`${item.name} is held for you. Pick it up within 30 minutes.`);
    show('mine');
  } catch (err) {
    toast(message(err), true);
    loadItems();
  }
}

$('item-search').addEventListener('input', renderItems);

// ---------- My loans ----------

async function loadMine() {
  try {
    const data = await api('GET', '/loans?mine=true');
    state.loans = data.loans;
    renderMine();
  } catch (err) {
    if (state.token) toast(message(err), true);
  }
}

function renderMine() {
  const active = state.loans.filter((l) => l.status === 'held' || l.status === 'checked_out');
  const past = state.loans.filter((l) => !active.includes(l));

  $('mine-active').replaceChildren(
    ...(active.length
      ? active.map(myLoanCard)
      : [empty('Nothing borrowed right now. Find something under Borrow.')]),
  );
  $('mine-history').replaceChildren(
    ...(past.length
      ? past.map((l) =>
          el('div', { class: 'row' }, [
            el('span', { text: l.itemName || 'Item' }),
            el('span', {}, [
              el('span', { class: `badge ${l.status}`, text: STATUS_NAMES[l.status] }),
              document.createTextNode(` ${dateTime(l.returnedAt || l.createdAt)}`),
            ]),
          ]),
        )
      : [empty('No past loans yet.')]),
  );
}

// What the resident sees about the pickup-code email (emailStatus on the loan).
const EMAIL_NOTES = {
  pending: 'Email: on its way',
  sending: 'Email: on its way',
  sent: 'Email: sent',
  failed: 'Email: could not be delivered. Use the code shown here.',
};

function myLoanCard(loan) {
  if (loan.status === 'held') {
    const left = minutesLeft(loan.pickupDeadline);
    const when =
      left > 0
        ? `Pick up at the front desk by ${time(loan.pickupDeadline)} (${inWords(left)} left)`
        : 'The pickup window has passed. This hold will be released.';
    const code = loan.pickupCode
      ? el('div', { class: 'code' }, [
          el('div', { class: 'label', text: 'Pickup code' }),
          el('div', { class: 'digits', text: loan.pickupCode }),
        ])
      : el('div', { class: 'code' }, [
          el('div', { class: 'label', text: 'Pickup code' }),
          el('div', { class: 'when', text: 'Sent to your email' }),
        ]);
    const cancel = el('button', { type: 'button', class: 'ghost', text: 'Cancel claim' });
    cancel.addEventListener('click', async () => {
      cancel.disabled = true;
      try {
        await api('POST', `/loans/${loan.id}/cancel`);
        toast(`${loan.itemName || 'Item'} is back in the pool.`);
        loadMine();
      } catch (err) {
        toast(message(err), true);
        cancel.disabled = false;
      }
    });
    return el('article', { class: 'card loan' }, [
      el('div', {}, [
        el('h3', { text: loan.itemName || 'Item' }),
        el('span', { class: 'badge held', text: STATUS_NAMES.held }),
        el('div', { class: 'when', text: when }),
        EMAIL_NOTES[loan.emailStatus]
          ? el('div', { class: 'when muted', text: EMAIL_NOTES[loan.emailStatus] })
          : null,
      ]),
      el('div', { class: 'actions' }, [code, cancel]),
    ]);
  }

  return el('article', { class: `card loan${loan.overdue ? ' overdue' : ''}` }, [
    el('div', {}, [
      el('h3', { text: loan.itemName || 'Item' }),
      loan.overdue
        ? el('span', { class: 'badge overdue', text: 'Overdue' })
        : el('span', { class: 'badge checked_out', text: STATUS_NAMES.checked_out }),
      el('div', {
        class: 'when',
        text: loan.overdue
          ? `Was due ${dateTime(loan.dueAt)}. Please return it to the front desk.`
          : `Return to the front desk by ${dateTime(loan.dueAt)}`,
      }),
    ]),
  ]);
}

// ---------- Front desk ----------

function borrower(loan) {
  return loan.borrowerName || `Borrower ${loan.borrowerId.slice(0, 8)}`;
}

async function loadDesk() {
  try {
    const [held, out, notices] = await Promise.all([
      api('GET', '/loans?mine=false&status=held'),
      api('GET', '/loans?mine=false&status=checked_out'),
      api('GET', '/desk/notices'),
    ]);
    state.deskLoans = { held: held.loans, out: out.loans };
    state.notices = notices.notices;
    renderDesk();
  } catch (err) {
    if (state.token) toast(message(err), true);
  }
}

function renderDesk() {
  const { held, out } = state.deskLoans;
  const notices = state.notices;
  // The desk redraws on a timer. A condition the staff already picked has to
  // survive that redraw, or the return goes out with no condition.
  const kept = new Map();
  for (const select of document.querySelectorAll('#desk-out select')) {
    const id = select.closest('article')?.dataset.loanId;
    if (id && select.value) kept.set(id, select.value);
  }
  $('notice-count').textContent = String(notices.length);
  $('desk-notices').replaceChildren(
    ...(notices.length ? notices.map(noticeCard) : [empty('Every pickup email has gone out.')]),
  );
  $('held-count').textContent = String(held.length);
  $('out-count').textContent = String(out.length);
  $('desk-held').replaceChildren(
    ...(held.length ? held.map(heldCard) : [empty('Nobody is waiting for a pickup.')]),
  );
  // Overdue first, then soonest due.
  const sorted = [...out].sort(
    (a, b) => Number(b.overdue) - Number(a.overdue) || new Date(a.dueAt) - new Date(b.dueAt),
  );
  $('desk-out').replaceChildren(
    ...(sorted.length
      ? sorted.map((loan) => outCard(loan, kept.get(loan.id)))
      : [empty('Nothing is checked out.')]),
  );
}

function noticeCard(notice) {
  const button = el('button', { type: 'button', class: 'ghost', text: 'Send email again' });
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await api('POST', `/desk/notices/${notice.loanId}/resend`);
      toast(`Queued another email for ${borrower(notice)}.`);
      loadDesk();
    } catch (err) {
      toast(message(err), true);
      button.disabled = false;
    }
  });
  return el('article', { class: 'card loan' }, [
    el('div', {}, [
      el('h3', { text: notice.itemName || 'Item' }),
      el('div', { text: notice.borrowerName }),
      el('div', { class: 'when', text: 'The pickup email never arrived. Read them this code.' }),
    ]),
    el('div', { class: 'code' }, [
      el('div', { class: 'label', text: 'Pickup code' }),
      el('div', { class: 'digits', text: notice.pickupCode }),
    ]),
    button,
  ]);
}

function heldCard(loan) {
  const input = el('input', {
    inputmode: 'numeric',
    maxlength: '6',
    placeholder: '000000',
    'aria-label': `Pickup code for ${loan.itemName}`,
    autocomplete: 'off',
  });
  const button = el('button', { type: 'submit', class: 'primary', text: 'Hand over' });
  const left = minutesLeft(loan.pickupDeadline);

  const form = el('form', { class: 'handover' }, [input, button]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = input.value.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      toast('A pickup code is 6 digits.', true);
      input.focus();
      return;
    }
    button.disabled = true;
    try {
      const loanAfter = await api('POST', `/loans/${loan.id}/pickup`, { body: { code } });
      toast(`Handed over ${loan.itemName}. Due back ${dateTime(loanAfter.dueAt)}.`);
      loadDesk();
    } catch (err) {
      toast(message(err), true);
      button.disabled = false;
      input.select();
      if (err.type === 'invalid-state') loadDesk();
    }
  });

  return el('article', { class: 'card loan' }, [
    el('div', {}, [
      el('h3', { text: loan.itemName || 'Item' }),
      el('div', { text: borrower(loan) }),
      el('div', {
        class: 'when',
        text:
          left > 0
            ? `Claimed ${time(loan.createdAt)} · ${inWords(left)} left to pick up`
            : 'Pickup window has passed',
      }),
    ]),
    form,
  ]);
}

function outCard(loan, selected) {
  const condition = el('select', { 'aria-label': `Condition of ${loan.itemName || 'item'}` }, [
    el('option', { value: '', text: 'Condition' }),
    el('option', { value: 'good', text: 'Good' }),
    el('option', { value: 'worn', text: 'Worn' }),
    el('option', { value: 'damaged', text: 'Damaged' }),
  ]);
  if (selected) condition.value = selected;
  const button = el('button', { type: 'button', class: 'ghost', text: 'Mark returned' });
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      // No selection sends no body, which is what a 1.0 client does.
      const body = condition.value ? { condition: condition.value } : undefined;
      await api('POST', `/loans/${loan.id}/return`, body ? { body } : {});
      toast(`${loan.itemName} is back and available again.`);
      loadDesk();
    } catch (err) {
      toast(message(err), true);
      button.disabled = false;
    }
  });

  return el(
    'article',
    { class: `card loan${loan.overdue ? ' overdue' : ''}`, 'data-loan-id': loan.id },
    [
      el('div', {}, [
        el('h3', { text: loan.itemName || 'Item' }),
        el('div', { text: borrower(loan) }),
        el('div', { class: 'when' }, [
          loan.overdue ? el('span', { class: 'badge overdue', text: 'Overdue' }) : null,
          document.createTextNode(` Due ${dateTime(loan.dueAt)}`),
        ]),
      ]),
      el('div', { class: 'handover' }, [condition, button]),
    ],
  );
}

$('desk-refresh').addEventListener('click', loadDesk);

// ---------- Manager: items ----------

function renderItemsTable() {
  const body = $('items-table');
  if (state.items.length === 0) {
    body.replaceChildren(
      el('tr', {}, [el('td', { colspan: '4', class: 'muted', text: 'No items yet.' })]),
    );
    return;
  }
  body.replaceChildren(
    ...state.items.map((item) =>
      el('tr', {}, [
        el('td', {}, [
          el('strong', { text: item.name }),
          item.description ? el('div', { class: 'muted', text: item.description }) : null,
        ]),
        el('td', { text: `${item.available} / ${item.count}` }),
        el('td', { text: inWords(item.loanHours * 60) }),
        el('td', { text: item.eligibleRoles.map((r) => ROLE_NAMES[r] || r).join(', ') }),
      ]),
    ),
  );
}

$('new-item').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('new-item-error');
  error.hidden = true;
  const roles = [...document.querySelectorAll('#new-item input[type=checkbox]:checked')].map(
    (c) => c.value,
  );
  const body = {
    name: $('ni-name').value.trim(),
    count: Number($('ni-count').value),
    loanHours: Number($('ni-hours').value),
    eligibleRoles: roles,
  };
  const description = $('ni-desc').value.trim();
  if (description) body.description = description;

  let problem = null;
  if (!body.name) problem = 'Give the item a name.';
  else if (!Number.isInteger(body.count) || body.count < 1 || body.count > 500)
    problem = 'How many must be between 1 and 500.';
  else if (!Number.isInteger(body.loanHours) || body.loanHours < 1 || body.loanHours > 168)
    problem = 'Loan hours must be between 1 and 168.';
  else if (roles.length === 0) problem = 'Choose at least one group who may borrow it.';
  if (problem) {
    error.textContent = problem;
    error.hidden = false;
    return;
  }

  try {
    await api('POST', '/items', { body });
    toast(`${body.name} added.`);
    event.target.reset();
    loadItems();
  } catch (err) {
    error.textContent = message(err);
    error.hidden = false;
  }
});

// ---------- All loans ----------

async function loadAll() {
  const status = $('all-filter').value;
  try {
    const data = await api('GET', `/loans?mine=false${status ? `&status=${status}` : ''}`);
    state.allLoans = data.loans;
    renderAll();
  } catch (err) {
    if (state.token) toast(message(err), true);
  }
}

function renderAll() {
  const body = $('all-table');
  if (state.allLoans.length === 0) {
    body.replaceChildren(
      el('tr', {}, [el('td', { colspan: '5', class: 'muted', text: 'No loans to show.' })]),
    );
    return;
  }
  body.replaceChildren(
    ...state.allLoans.map((loan) =>
      el('tr', {}, [
        el('td', { text: loan.itemName || 'Item' }),
        el('td', { text: borrower(loan) }),
        el('td', {}, [
          loan.overdue
            ? el('span', { class: 'badge overdue', text: 'Overdue' })
            : el('span', { class: `badge ${loan.status}`, text: STATUS_NAMES[loan.status] }),
          // Condition recorded by the desk on return (contract 1.1.0); absent otherwise.
          loan.condition
            ? el('span', { class: 'muted', text: ` · ${CONDITION_NAMES[loan.condition]}` })
            : null,
        ]),
        el('td', { text: dateTime(loan.createdAt) }),
        el('td', { text: dateTime(loan.dueAt) }),
      ]),
    ),
  );
}

$('all-filter').addEventListener('change', loadAll);

// ---------- Keep things fresh ----------

// Countdowns tick, and the front desk sees new claims without refreshing.
setInterval(() => {
  if (!state.token || document.hidden) return;
  if (state.view === 'desk') loadDesk();
  else if (state.view === 'mine') renderMine();
}, 20000);

if (!restoreSession()) show('signin');
