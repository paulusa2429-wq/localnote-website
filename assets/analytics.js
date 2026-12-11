/* Proofaro site analytics: PostHog in cookieless mode, alongside GoatCounter until the switch is done.
   - Nothing runs until KEY is filled in below.
   - No cookies and nothing stored in the browser (cookieless_mode 'always', memory persistence).
   - No click recording, no session replay, no person profiles.
   - Every event the site already counts in GoatCounter (events/<name>/<value>) is copied to PostHog
     as event <name> with property value. Pasted text, emails and checked values are never sent.
   PostHog adds the browser's language ($browser_language) to each event by itself. */
(function () {
  var KEY = '' // PostHog project API key (starts with phc_). Paste it here once the PostHog project exists.
  var HOST = 'https://us.i.posthog.com' // use https://eu.i.posthog.com if the project was made in PostHog's EU region
  if (!KEY) return

  var queue = []
  var ph = null
  function send(name, props) {
    if (ph) { try { ph.capture(name, props) } catch (e) {} } else if (queue.length < 50) queue.push([name, props])
  }
  function forward(vars) {
    if (!vars || !vars.event) return
    var m = String(vars.path || '').match(/^\/?events\/([a-z0-9_]{1,60})(?:\/([^?#]{1,40}))?/i)
    if (!m) return
    send(m[1], m[2] ? { value: m[2] } : {})
  }

  // copy GoatCounter events: wrap its count() once it exists, and stand in for it if it never loads
  // (for example when a blocker stops it), so the site's own calls still reach PostHog
  var ticks = 0
  var iv = setInterval(function () {
    ticks++
    var gc = window.goatcounter = window.goatcounter || {}
    if (typeof gc.count === 'function' && !gc.count.__pf) {
      var real = gc.count
      var wrapped = function (vars) { forward(vars); return real.apply(this, arguments) }
      wrapped.__pf = true
      gc.count = wrapped
    } else if (typeof gc.count !== 'function' && ticks === 10) {
      var stand = function (vars) { forward(vars) }
      stand.__pf = true
      gc.count = stand
    }
    if (ticks > 50) clearInterval(iv)
  }, 300)

  function start() {
    var s = document.createElement('script')
    s.src = '/assets/posthog.js'
    s.async = true
    s.onload = function () {
      try {
        window.posthog.init(KEY, {
          api_host: HOST,
          cookieless_mode: 'always',
          persistence: 'memory',
          person_profiles: 'never',
          autocapture: false,
          capture_pageview: true,
          capture_pageleave: false,
          disable_session_recording: true,
          capture_performance: false,
          capture_dead_clicks: false,
          capture_heatmaps: false,
          disable_surveys: false,
          loaded: function (p) {
            ph = p
            for (var i = 0; i < queue.length; i++) p.capture(queue[i][0], queue[i][1])
            queue = []
          }
        })
      } catch (e) {}
    }
    document.head.appendChild(s)
  }
  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start)
})()
