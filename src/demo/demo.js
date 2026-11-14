// Dibs demo front end. A plain browser script with no libraries.
//
// It is just another API client: it signs in with POST /auth/token, keeps the
// token in memory, and sends it as "Authorization: Bearer ..." on every call.
// All rules (who may claim, who may pick up, stock counts) are enforced by the
// server; this page only shows what the server answers.
//
// Text from the server is always inserted with textContent, never innerHTML,
// so an item name can't inject markup into the page.
'use strict';

const state = {
  token: null, // the access token from POST /auth/token
  user: null, // { id, role, buildingId, email } read from the token
  lastClaim: null, // { key, body } of the last claim, for the retry button
};

const $ = (id) => document.getElementById(id);

// ---------- Small DOM helpers ----------

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'text') node.textContent = value;
    else if (name === 'onClick') node.addEventListener('click', value);
    else node.setAttribute(name, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function emptyRow(colspan, message) {
  return el('tr', {}, [el('td', { colspan: String(colspan), class: 'empty', text: message })]);
}

// ---------- Tokens ----------

function base64url(text) {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Reads the claims out of a JWT for display only. The server verifies the
// signature; the page never trusts these values for anything.
function readClaims(token) {
  const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(payload));
}

// A token that claims to be a manager in the caller's building, signed with a
// made-up secret. The server must reject it.
function forgedToken() {
  const claims = state.user
    ? { sub: state.user.id, building: state.user.buildingId }
    : {
        sub: '00000000-0000-4000-8000-000000000001',
        building: '00000000-0000-4000-8000-000000000000',
      };
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ ...claims, role: 'manager', exp: 4102444800 }));
  return `${header}.${payload}.${base64url('not-the-real-signature')}`;
}

// The same claims with "alg": "none" and no signature at all.
function algNoneToken() {
  const claims = state.user
    ? { sub: state.user.id, building: state.user.buildingId }
    : {
        sub: '00000000-0000-4000-8000-000000000001',
        building: '00000000-0000-4000-8000-000000000000',
      };
  const header = base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ ...claims, role: 'manager', exp: 4102444800 }));
  return `${header}.${payload}.`;
}

function shorten(token) {
  return token.length > 24 ? `${token.slice(0, 20)}…` : token;
}

// ---------- Calling the API and logging it ----------

/**
 * Sends one request and adds it to the log.
 * @param {string} method
 * @param {string} path
 * @param {{ body?: object, token?: string|null, idempotencyKey?: string, note?: string }} opts
 * @returns {Promise<{ status: number, body: any, headers: Headers }>}
 */
async function api(method, path, opts = {}) {
  const token = opts.token === undefined ? state.token : opts.token;
  const headers = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

  const res = await fetch(path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  logEntry({ method, path, headers, reqBody: opts.body, res, body, note: opts.note });
  return { status: res.status, body, headers: res.headers };
}

function logEntry({ method, path, headers, reqBody, res, body, note }) {
  const shownHeaders = { ...headers };
  if (shownHeaders.Authorization) {
    shownHeaders.Authorization = `Bearer ${shorten(shownHeaders.Authorization.slice(7))}`;
  }
  let shownBody = reqBody;
  if (reqBody && reqBody.password) shownBody = { ...reqBody, password: '••••••' };

  const requestText = [
    `${method} ${path}`,
    ...Object.entries(shownHeaders).map(([k, v]) => `${k}: ${v}`),
    shownBody === undefined ? '' : `\n${JSON.stringify(shownBody, null, 2)}`,
  ]
    .join('\n')
    .trim();

  const responseHeaders = ['X-Request-Id', 'Idempotent-Replayed', 'Location']
    .filter((name) => res.headers.get(name))
    .map((name) => `${name}: ${res.headers.get(name)}`);
  const responseText = [
    ...responseHeaders,
    body === null ? '(no body)' : JSON.stringify(body, null, 2),
  ].join('\n');

  const ok = res.status < 400;
  const entry = el('li', { class: 'entry' }, [
    el('div', { class: 'entry-head' }, [
      el('span', { text: `${method} ${path}` }),
      el('span', { class: ok ? 'code-ok' : 'code-bad', text: `${res.status} ${res.statusText}` }),
    ]),
  ]);
  if (note) entry.append(el('div', { class: 'note', text: note }));
  entry.append(el('pre', { text: `→ request\n${requestText}` }));
  entry.append(el('pre', { text: `← response\n${responseText}` }));
  $('log').prepend(entry);
}

// ---------- Sign in ----------

async function signIn(email) {
  const password = $('password').value;
  const { status, body } = await api('POST', '/auth/token', {
    body: { email, password },
    token: null,
  });
  if (status !== 200) return;
  state.token = body.accessToken;
  const claims = readClaims(state.token);
  state.user = { id: claims.sub, role: claims.role, buildingId: claims.building, email };
  state.lastClaim = null;
  $('retry-claim').disabled = true;
  $('who').textContent = `Signed in as ${email} (${claims.role})`;
  await Promise.all([loadItems(), loadLoans()]);
}

// ---------- Items and claims ----------

async function loadItems() {
  const tbody = $('items');
  if (!state.token) return;
  const { status, body } = await api('GET', '/items');
  tbody.replaceChildren();
  if (status !== 200) {
    tbody.append(emptyRow(4, `Could not load items (${status}).`));
    return;
  }
  if (body.items.length === 0) tbody.append(emptyRow(4, 'No items you may borrow.'));
  for (const item of body.items) {
    tbody.append(
      el('tr', {}, [
        el('td', { text: item.name }),
        el('td', { text: `${item.available} / ${item.count}` }),
        el('td', { text: item.eligibleRoles.join(', ') }),
        el('td', {}, [
          el('button', { type: 'button', text: 'Claim', onClick: () => claim(item.id) }),
        ]),
      ]),
    );
  }
}

async function claim(itemTypeId) {
  // A new key for each new claim; the retry button reuses it.
  const key = `demo-${crypto.randomUUID()}`;
  state.lastClaim = { key, body: { itemTypeId } };
  $('retry-claim').disabled = false;
  await api('POST', '/loans', { body: { itemTypeId }, idempotencyKey: key });
  await Promise.all([loadItems(), loadLoans()]);
}

async function retryClaim() {
  if (!state.lastClaim) return;
  await api('POST', '/loans', {
    body: state.lastClaim.body,
    idempotencyKey: state.lastClaim.key,
    note: 'Same Idempotency-Key and body as the last claim: expect the same loan back, not a new one.',
  });
  await Promise.all([loadItems(), loadLoans()]);
}

// ---------- Loans, pickup and return ----------

async function loadLoans() {
  const tbody = $('loans');
  if (!state.token) return;
  const path = state.user.role === 'resident' ? '/loans' : '/loans?mine=false';
  const { status, body } = await api('GET', path);
  tbody.replaceChildren();
  if (status !== 200) {
    tbody.append(emptyRow(3, `Could not load loans (${status}).`));
    return;
  }
  const active = body.loans.filter((l) => l.status === 'held' || l.status === 'checked_out');
  if (active.length === 0) tbody.append(emptyRow(3, 'No held or checked-out loans.'));
  for (const loan of active) tbody.append(loanRow(loan));
}

function loanRow(loan) {
  const desk = el('div', { class: 'desk' });
  if (loan.status === 'held') {
    const code = el('input', {
      type: 'text',
      inputmode: 'numeric',
      maxlength: '6',
      placeholder: 'code',
      'aria-label': `Pickup code for ${loan.itemName}`,
    });
    desk.append(
      code,
      el('button', { type: 'button', text: 'Pick up', onClick: () => pickup(loan.id, code.value) }),
    );
  } else {
    desk.append(
      el('button', { type: 'button', text: 'Return', onClick: () => returnLoan(loan.id) }),
    );
  }
  const when =
    loan.status === 'held'
      ? `until ${new Date(loan.pickupDeadline).toLocaleTimeString()}`
      : `due ${new Date(loan.dueAt).toLocaleTimeString()}`;
  return el('tr', {}, [
    el('td', { text: loan.itemName }),
    el('td', {}, [el('span', { class: 'status', text: loan.status }), ` ${when}`]),
    el('td', {}, [desk]),
  ]);
}

async function pickup(loanId, code) {
  await api('POST', `/loans/${loanId}/pickup`, { body: { code } });
  await Promise.all([loadItems(), loadLoans()]);
}

async function returnLoan(loanId) {
  await api('POST', `/loans/${loanId}/return`);
  await Promise.all([loadItems(), loadLoans()]);
}

// ---------- Security checks ----------

async function attack(kind) {
  if (kind === 'forged') {
    await api('GET', '/items', {
      token: forgedToken(),
      note: 'Claims role "manager", signed with a guessed secret. Expect 401.',
    });
  } else if (kind === 'none') {
    await api('GET', '/items', {
      token: algNoneToken(),
      note: 'Header says "alg": "none" and there is no signature. Expect 401.',
    });
  } else {
    await api('GET', '/items', { token: null, note: 'No Authorization header. Expect 401.' });
  }
}

// ---------- Wiring ----------

document.querySelectorAll('[data-signin]').forEach((button) => {
  button.addEventListener('click', () => signIn(button.dataset.signin));
});
document.querySelectorAll('[data-attack]').forEach((button) => {
  button.addEventListener('click', () => attack(button.dataset.attack));
});
$('refresh-items').addEventListener('click', loadItems);
$('refresh-loans').addEventListener('click', loadLoans);
$('retry-claim').addEventListener('click', retryClaim);
$('clear-log').addEventListener('click', () => $('log').replaceChildren());
