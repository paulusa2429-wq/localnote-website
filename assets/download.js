/* Proofaro download flow — redesign spec §22.1, pre-launch fixes A1/A2/B1.
   Renders the download CTA into every [data-pf-download] block. Since the
   invite-only change this script is included ONLY on /download.html (the
   unlinked, noindex page that goes in invite emails) — never on public pages.
   - Mac + Apple Silicon: "Download for Mac (Apple Silicon)", a plain link to
     the direct Proofaro.dmg asset (same tab, no GitHub page in between).
   - Mac + unknown chip: "Download for Mac" — we never claim a chip we could
     not detect.
   - Mac + Intel: there is no Intel build, so no download link — the visitor
     sees "Proofaro needs a Mac with Apple silicon (M1 or newer)."
   - Not a Mac: "Proofaro is Mac-only for now. Get notified for Windows" with
     an email field that posts to the same FormSubmit endpoint as the invite
     form (window.PROOFARO_INVITE_ENDPOINT).
   A click starts the download in a hidden iframe and ~1.5 s later the page
   navigates to /download/started, which fires the GoatCounter
   download_started event with the chip type. (The original same-tab +
   300 ms flow raced GitHub's redirect chain and could abort the download;
   see the A2 note at the click handler.) */
(function () {
  var DMG_URL = 'https://github.com/paulusa2429-wq/localnote-releases/releases/latest/download/Proofaro.dmg';
  window.PF_DOWNLOAD_URL = DMG_URL;
  var FALLBACK_ENDPOINT = 'https://formsubmit.co/ajax/df25c6b83a284d12469f08ade02fac2b';

  var css = [
    '.pf-dl{margin-top:20px;text-align:center}',
    '.pf-dl-alt{display:inline-block;margin-top:10px;font-size:14px;font-weight:650;color:#5215ac}',
    '.pf-dl-note{font-size:17px;font-weight:650;color:#1A0A35;margin:0 0 12px}',
    '.pf-dl-form{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin:0}',
    '.pf-dl-form input{font:inherit;font-size:15px;padding:11px 14px;border:1px solid #d8c7ed;border-radius:12px;min-width:min(280px,80vw);color:#1A0A35;background:#fff}',
    '.pf-dl-form input:focus{outline:3px solid #b277ef;outline-offset:1px}',
    '.pf-dl-msg{font-size:14.5px;color:#3d3652;margin:10px 0 0}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function gcEvent(name) {
    try {
      if (window.goatcounter && window.goatcounter.count) {
        window.goatcounter.count({ path: 'events/' + name, title: name, event: true });
      }
    } catch (e) {}
  }

  function webglRenderer() {
    try {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return '';
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      var r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return String(r || '');
    } catch (e) { return ''; }
  }

  /* Honest chip detection. Returns {os:'mac'|'windows'|'other', chip:'arm'|'intel'|'unknown'|null}.
     - Chromium exposes the real architecture via userAgentData.
     - Otherwise the WebGL renderer names the GPU ("Apple M1", "Intel ...").
     - The UA string is NOT trusted for the chip: Safari reports "Intel Mac
       OS X" on Apple Silicon too, so an unreadable signal stays 'unknown'
       and the button makes no chip claim. */
  function detect() {
    return new Promise(function (resolve) {
      var ua = navigator.userAgent || '';
      var plat = navigator.platform || '';
      var isAppleMobile = /iPhone|iPod/.test(ua) || (/iPad/.test(ua));
      var looksMac = /Macintosh|Mac OS X/.test(ua) || /^Mac/.test(plat);
      // iPadOS in desktop mode poses as a Mac but has a touch screen; a real
      // Mac reports maxTouchPoints 0.
      var isMac = !isAppleMobile && looksMac && !(navigator.maxTouchPoints > 1 && /^Mac/.test(plat) && !/Firefox/.test(ua));
      if (!isMac) {
        resolve({ os: /Windows/.test(ua) ? 'windows' : 'other', chip: null });
        return;
      }
      function fallback() {
        var r = webglRenderer();
        if (/Apple M\d|Apple GPU/i.test(r)) { resolve({ os: 'mac', chip: 'arm' }); return; }
        if (/Intel/i.test(r)) { resolve({ os: 'mac', chip: 'intel' }); return; }
        resolve({ os: 'mac', chip: 'unknown' });
      }
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        navigator.userAgentData.getHighEntropyValues(['architecture', 'platform']).then(function (v) {
          if (v && v.architecture === 'arm') { resolve({ os: 'mac', chip: 'arm' }); return; }
          if (v && v.architecture === 'x86') { resolve({ os: 'mac', chip: 'intel' }); return; }
          fallback();
        }).catch(fallback);
      } else {
        fallback();
      }
    });
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderMac(el, chip) {
    // B1: there is no Intel build (arm64 only), so an Intel Mac gets the
    // requirement message instead of a download link.
    if (chip === 'intel') {
      el.innerHTML = '<p class="pf-dl-note">Proofaro needs a Mac with Apple silicon (M1 or newer).</p>';
      return;
    }
    var label = chip === 'arm' ? 'Download for Mac (Apple Silicon)' : 'Download for Mac';
    el.innerHTML =
      '<a class="btn big pf-dl-main" href="' + DMG_URL + '" data-dl="' + chip + '">' + esc(label) + '</a>';
  }

  function renderNonMac(el, os) {
    el.innerHTML =
      '<p class="pf-dl-note">Proofaro is Mac-only for now. Get notified for Windows</p>' +
      '<form class="pf-dl-form" novalidate>' +
      '<input type="email" name="email" required autocomplete="email" placeholder="you@example.com" aria-label="Email address">' +
      '<button class="btn" type="submit">Notify me</button>' +
      '</form>' +
      '<p class="pf-dl-msg" role="status"></p>';
    var form = el.querySelector('form');
    var msg = el.querySelector('.pf-dl-msg');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = form.elements.email.value.trim();
      if (!email || form.elements.email.validity && !form.elements.email.validity.valid) {
        msg.textContent = 'Please enter a valid email address.';
        form.elements.email.focus();
        return;
      }
      var endpoint = window.PROOFARO_INVITE_ENDPOINT || FALLBACK_ENDPOINT;
      var btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      msg.textContent = 'Adding you to the list…';
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email,
          operating_system: os === 'windows' ? 'Windows' : 'Other (not a Mac)',
          request_type: 'windows_notify',
          _honey: ''
        }),
        keepalive: true
      }).then(function (r) {
        if (!r.ok) throw new Error('not accepted');
        gcEvent('windows_notify');
        el.innerHTML = '<p class="pf-dl-note">Thanks — we\u2019ll email you when Proofaro comes to Windows.</p>';
      }).catch(function () {
        btn.disabled = false;
        msg.textContent = 'Could not save that just now. Please try again, or email invites@proofaro.ai.';
      });
    });
  }

  function render(el, det) {
    el.classList.add('pf-dl');
    if (det.os === 'mac') renderMac(el, det.chip);
    else renderNonMac(el, det.os);
  }

  // A download click (A2, fixed 2026-12-04): the old flow let the plain
  // <a href> start the download in this tab and navigated to the started
  // page ~300 ms later — but the .dmg URL is a GitHub redirect chain, and
  // navigating the tab away before the chain resolved aborted the download
  // (seen live 2026-12-04: first click produced no file; the manual link
  // on the started page did). Now the click is intercepted: the download
  // starts in a hidden iframe (its request is independent of this tab's
  // navigation) and the tab follows to the started page after 1500 ms,
  // giving the redirect chain time to hand the file to the browser's
  // download manager. The started page keeps its manual-download links as
  // the fallback if anything still goes wrong.
  document.addEventListener('click', function (e) {
    var t = e.target;
    var a = t && t.closest ? t.closest('a[data-dl]') : null;
    if (!a) return;
    e.preventDefault();
    var chip = a.getAttribute('data-dl') || 'unknown';
    var frame = document.getElementById('pf-dl-frame');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'pf-dl-frame';
      frame.style.display = 'none';
      frame.setAttribute('aria-hidden', 'true');
      document.body.appendChild(frame);
    }
    frame.src = a.href;
    setTimeout(function () {
      location.href = '/download/started?chip=' + encodeURIComponent(chip);
    }, 1500);
  });

  function init() {
    var blocks = document.querySelectorAll('[data-pf-download]');
    if (!blocks.length) return;
    detect().then(function (det) {
      blocks.forEach(function (el) { render(el, det); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
