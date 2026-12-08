/* Invite-form Formspree failover wiring check (Dec 8).
   Extracts the REAL endpoint + wireInviteForm scripts from three pages
   (home variant, main variant, add-in variant) and runs them in a vm
   with a fake DOM and a scenario-driven fetch stub:
     A  FormSubmit OK            -> Formspree never called, invite_submit only
     B  FormSubmit HTTP 521      -> Formspree called with mirrored payload,
                                    invite_submit + invite_submit_backup
     C  both fail                -> no invite_submit, mailto fallback shown
     D  FormSubmit hangs         -> abort timeout fails over to Formspree
   Plus static checks: the approved privacy sentence is present, and every
   CSP page allows formspree.io in connect-src.
   Run: node test/invite-failover.test.cjs -> exit 0 only if all pass. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FORMSUBMIT = 'https://formsubmit.co/ajax/df25c6b83a284d12469f08ade02fac2b';
const FORMSPREE = 'https://formspree.io/f/xbgylbkv';
const PAGES = ['index.html', 'agencies.html', path.join('addin', 'index.html')];

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}

function scriptsOf(file) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const blocks = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) { if (!/\bsrc\s*=/.test(m[1])) blocks.push(m[2]); }
  return {
    endpoint: blocks.find(b => b.includes('PROOFARO_INVITE_ENDPOINT')),
    wire: blocks.find(b => b.includes('function wireInviteForm')),
  };
}

function makeEl() {
  return {
    value: '', checked: false, hidden: false, textContent: '', children: [],
    dataset: {}, style: {}, _listeners: {},
    addEventListener(t, f) { (this._listeners[t] = this._listeners[t] || []).push(f); },
    focus() {},
    appendChild(c) { this.children.push(c); return c; },
  };
}

function abortErr() { const e = new Error('The operation was aborted'); e.name = 'AbortError'; return e; }

function makeFetch(scenario, calls) {
  return (url, opts = {}) => {
    calls.push({ url, opts, payload: JSON.parse(opts.body || '{}') });
    const isBackup = url.includes('formspree.io');
    if (scenario === 'A') return Promise.resolve({ ok: true, status: 200 });
    if (scenario === 'B') return isBackup ? Promise.resolve({ ok: true, status: 200 }) : Promise.resolve({ ok: false, status: 521 });
    if (scenario === 'C') return isBackup ? Promise.resolve({ ok: false, status: 500 }) : Promise.reject(new Error('network down'));
    // D: primary hangs until its AbortSignal fires; backup succeeds
    if (!isBackup) return new Promise((_, reject) => {
      const s = opts.signal;
      if (!s) return; // never settles — the abort timer is the only way out
      if (s.aborted) reject(abortErr()); else s.addEventListener('abort', () => reject(abortErr()));
    });
    return Promise.resolve({ ok: true, status: 200 });
  };
}

async function runScenario(page, scenario) {
  const { endpoint, wire } = scriptsOf(page);
  const events = [], calls = [];
  const byId = {};
  const form = makeEl();
  const submitBtn = makeEl();
  form.elements = {
    email: Object.assign(makeEl(), { value: 'dana@example.com' }),
    operating_system: Object.assign(makeEl(), { value: 'macOS' }),
    role: Object.assign(makeEl(), { value: 'Consultant' }),
    common_mistake: Object.assign(makeEl(), { value: 'Sent the old price' }),
    _honey: Object.assign(makeEl(), { value: '' }),
    wtp: Object.assign(makeEl(), { value: '' }),
    source: Object.assign(makeEl(), { value: '' }),
  };
  form.reportValidity = () => true;
  form.reset = () => { form.resetCalled = (form.resetCalled || 0) + 1; };
  form.querySelector = () => submitBtn;
  byId['invite-form'] = form;
  byId['invite-terms'] = Object.assign(makeEl(), { checked: true });
  byId['invite-mistake'] = Object.assign(makeEl(), { value: 'prefilled' });
  const msg = makeEl();
  byId['invite-message'] = msg;
  const documentStub = {
    getElementById(id) { return byId[id] || (byId[id] = makeEl()); },
    createElement() { return makeEl(); },
    createTextNode(t) { return { textContent: t, isText: true }; },
  };
  const sandbox = {
    document: documentStub,
    sessionStorage: { getItem: () => null },
    fetch: makeFetch(scenario, calls),
    // scale timers down (15s -> 15ms) so the timeout scenario stays fast
    setTimeout: (fn, ms, ...a) => setTimeout(fn, Math.min((ms || 0) * 0.001, 25), ...a),
    clearTimeout,
    AbortController,
    console,
  };
  sandbox.window = sandbox;
  sandbox.goatcounter = { count: o => events.push(o.path) };
  vm.createContext(sandbox);
  vm.runInContext(endpoint, sandbox);
  vm.runInContext(wire, sandbox);
  sandbox.wireInviteForm();
  const handler = (form._listeners.submit || [])[0];
  if (!handler) throw new Error('no submit handler wired');
  await handler({ preventDefault() {} });
  return { events, calls, msg, form };
}

(async () => {
  for (const page of PAGES) {
    const tag = page.replace(/[/.]/g, '_');

    const a = await runScenario(page, 'A');
    ok(`${tag} A: primary success -> exactly one call, to FormSubmit`,
      a.calls.length === 1 && a.calls[0].url === FORMSUBMIT, JSON.stringify(a.calls.map(c => c.url)));
    ok(`${tag} A: invite_submit fired, invite_submit_backup NOT fired`,
      a.events.includes('events/invite_submit') && !a.events.includes('events/invite_submit_backup'), JSON.stringify(a.events));
    ok(`${tag} A: success message + form reset`,
      a.msg.textContent.startsWith('You’re on the list') && a.form.resetCalled === 1, a.msg.textContent);

    const b = await runScenario(page, 'B');
    ok(`${tag} B: primary 521 -> failover call to the Formspree endpoint`,
      b.calls.length === 2 && b.calls[1].url === FORMSPREE, JSON.stringify(b.calls.map(c => c.url)));
    const p = b.calls[1] ? b.calls[1].payload : {};
    ok(`${tag} B: backup payload mirrors the FormSubmit fields`,
      p.email === 'dana@example.com' && p.role === 'Consultant' && p.operating_system === 'macOS' &&
      p.common_mistake === 'Sent the old price' && p.terms_accepted === 'yes', JSON.stringify(p));
    ok(`${tag} B: _replyto set, _honey mapped to _gotcha, JSON Accept header`,
      p._replyto === 'dana@example.com' && p._gotcha === '' && !('_honey' in p) &&
      b.calls[1].opts.headers.Accept === 'application/json', JSON.stringify(p) + ' ' + JSON.stringify(b.calls[1].opts.headers));
    ok(`${tag} B: invite_submit + invite_submit_backup fired, success shown`,
      b.events.includes('events/invite_submit') && b.events.includes('events/invite_submit_backup') &&
      b.msg.textContent.startsWith('You’re on the list'), JSON.stringify(b.events));

    const c = await runScenario(page, 'C');
    const anchor = c.msg.children.find(ch => ch.textContent === 'Email us instead');
    ok(`${tag} C: both fail -> no invite_submit event`,
      c.calls.length === 2 && !c.events.includes('events/invite_submit'), JSON.stringify(c.events));
    ok(`${tag} C: both fail -> 'Email us instead' mailto fallback shown`,
      !!anchor && String(anchor.href || '').startsWith('mailto:invites@proofaro.ai'),
      JSON.stringify(c.msg.children.map(ch => ch.textContent)));

    const d = await runScenario(page, 'D');
    ok(`${tag} D: primary hang -> abort timeout fails over to Formspree`,
      d.calls.length === 2 && d.calls[1].url === FORMSPREE &&
      d.events.includes('events/invite_submit_backup') && d.msg.textContent.startsWith('You’re on the list'),
      JSON.stringify(d.calls.map(x => x.url)) + ' ' + JSON.stringify(d.events));
  }

  // static checks
  const privacy = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
  ok('privacy: approved Formspree sentence present verbatim',
    privacy.includes('If FormSubmit is unavailable, the form sends through Formspree instead, so your request still reaches us.'));
  let cspPages = 0, cspOk = 0;
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        const meta = html.match(/<meta[^>]+Content-Security-Policy[^>]*>/i);
        if (meta) { cspPages++; if (/connect-src[^;]*https:\/\/formspree\.io/.test(meta[0])) cspOk++; }
      }
    }
  })(ROOT);
  ok(`static: every CSP page allows formspree.io in connect-src (${cspOk}/${cspPages})`, cspPages > 0 && cspOk === cspPages);

  console.log(`\n==== invite failover: ${pass} passed, ${fail} failed ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', e); process.exit(1); });
