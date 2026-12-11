"use strict";
(() => {
  // src/core.ts
  var BRIDGE_BASE = "http://127.0.0.1:47651";
  var BRIDGE_URL = `${BRIDGE_BASE}/check-draft`;
  var SEND_BUDGET_MS = 2e3;
  var CACHE_FRESH_MS = 3e4;
  var PRECOMPUTE_DEBOUNCE_MS = 800;
  var PRECOMPUTE_TIMEOUT_MS = 5e3;
  var normLines = (text) => text.replace(/\r\n?/g, "\n").split("\n");
  var isQuoteStart = (line) => {
    const t = line.trim();
    if (/^on .+ wrote:$/i.test(t)) return true;
    if (/^-{2,}\s*(original message|forwarded message)\s*-{2,}$/i.test(t)) return true;
    if (/^_{5,}$/.test(t)) return true;
    if (t.startsWith(">")) return true;
    return false;
  };
  var isHeaderBlockStart = (lines, i) => {
    if (!/^from:\s/i.test(lines[i].trim())) return false;
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      if (/^(sent|date):\s/i.test(lines[j].trim())) return true;
      if (lines[j].trim() === "") return false;
    }
    return false;
  };
  function stripQuotedHistory(bodyText) {
    const lines = normLines(bodyText);
    let cut = lines.length;
    for (let i = 0; i < lines.length; i++) {
      if (isQuoteStart(lines[i]) || isHeaderBlockStart(lines, i)) {
        cut = i;
        break;
      }
    }
    return lines.slice(0, cut).join("\n").trim();
  }
  var HEADER_LINE = /^(from|sent|date|to|cc|subject):\s*(.*)$/i;
  var ON_WROTE = /^on (.+) wrote:$/i;
  function splitOnWrote(content) {
    const clean = (s) => s.replace(/\bat\b/g, " ").replace(/\s+/g, " ").trim();
    const parses = (s) => Number.isFinite(Date.parse(clean(s)));
    const angled = content.match(/<([^>]+)>/);
    if (angled) {
      const before = content.slice(0, angled.index).replace(/,\s*$/, "");
      const cut = before.lastIndexOf(", ");
      if (cut > 0) {
        const date = before.slice(0, cut).trim();
        const name = before.slice(cut + 2).trim();
        if (name && parses(date)) return { from: `${name} <${angled[1].trim()}>`, date: clean(date) };
      }
      return null;
    }
    const parts = content.split(", ");
    for (let k = parts.length - 1; k >= 1; k--) {
      const date = parts.slice(0, k).join(", ");
      const from = parts.slice(k).join(", ").trim();
      if (from && parses(date)) return { from, date: clean(date) };
    }
    return null;
  }
  function parseQuotedHistory(bodyText) {
    const lines = normLines(bodyText);
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
      if (isQuoteStart(lines[i]) || isHeaderBlockStart(lines, i)) {
        start = i;
        break;
      }
    }
    if (start < 0) return [];
    const entries = [];
    let current = null;
    const flush = () => {
      if (!current) return;
      const text = current.text.join("\n").trim();
      if (text) entries.push({ from: current.from, date: current.date, text });
      current = null;
    };
    for (let i = start; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.replace(/^>\s?/, "");
      const t = line.trim();
      if (/^from:\s/i.test(t)) {
        let date = null;
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          const probe = lines[j].replace(/^>\s?/, "").trim();
          const m = probe.match(/^(sent|date):\s*(.+)$/i);
          if (m) {
            date = m[2].trim();
            break;
          }
          if (probe === "") break;
        }
        if (date) {
          flush();
          current = { from: t.replace(/^from:\s*/i, "").trim(), date, text: [] };
          continue;
        }
      }
      const on = t.match(ON_WROTE);
      if (on) {
        const split = splitOnWrote(on[1]);
        if (split) {
          flush();
          current = { ...split, text: [] };
          continue;
        }
      }
      if (/^-{2,}\s*(original message|forwarded message)\s*-{2,}$/i.test(t) || /^_{5,}$/.test(t)) continue;
      if (current) {
        if (HEADER_LINE.test(t) && current.text.length === 0) continue;
        current.text.push(line);
      }
    }
    flush();
    return entries;
  }
  function hashText(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (h << 5) + h + s.charCodeAt(i) | 0;
    return (h >>> 0).toString(16);
  }
  function fingerprintOf(snapshot) {
    const recipients = [...snapshot.recipients, ...snapshot.ccRecipients ?? []].map((r) => r.trim().toLowerCase()).sort().join("|");
    return hashText(`${recipients}
${snapshot.subject.trim()}
${stripQuotedHistory(snapshot.bodyText)}`);
  }
  function audienceKeyOf(snapshot) {
    return hashText([...snapshot.recipients, ...snapshot.ccRecipients ?? []].map((r) => r.trim().toLowerCase()).sort().join("|"));
  }
  function inputFor(snapshot, meetingId, opts) {
    const sender = snapshot.sender?.trim();
    const quotedHistory = parseQuotedHistory(snapshot.bodyText);
    return {
      draftText: stripQuotedHistory(snapshot.bodyText),
      recipients: snapshot.recipients,
      ...snapshot.ccRecipients?.length ? { ccRecipients: snapshot.ccRecipients } : {},
      subject: snapshot.subject,
      ...meetingId ? { meetingId } : {},
      ...sender ? { sender } : {},
      ...opts?.final ? { final: true } : {},
      ...opts?.mode ? { mode: opts.mode } : {},
      ...quotedHistory.length ? { quotedHistory } : {},
      ...snapshot.threadId ? { threadId: snapshot.threadId } : {}
    };
  }
  var isResult = (v) => {
    if (!v || typeof v !== "object") return false;
    const r = v;
    return (r.matchedMeeting === null || typeof r.matchedMeeting === "object") && Array.isArray(r.mismatches) && Array.isArray(r.candidates);
  };
  async function postBridge(deps) {
    if (!deps.token) return { kind: "no-token" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
    try {
      const res = await deps.fetchImpl(deps.url, {
        method: "POST",
        headers: { authorization: `Bearer ${deps.token}`, "content-type": "application/json" },
        body: JSON.stringify(deps.body),
        signal: controller.signal
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch (e) {
      if (controller.signal.aborted || e instanceof Error && e.name === "AbortError") return { kind: "timeout" };
      return { kind: "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function callBridge(deps) {
    const res = await postBridge({ fetchImpl: deps.fetchImpl, token: deps.token, url: deps.url ?? BRIDGE_URL, body: deps.input, timeoutMs: deps.timeoutMs });
    if ("kind" in res) return res;
    if (res.status === 200) return isResult(res.body) ? { kind: "ok", result: res.body } : { kind: "error", status: 200 };
    if (res.status === 401) return { kind: "unauthorized" };
    if (res.status === 403) return { kind: "refused" };
    return { kind: "error", status: res.status };
  }
  var bridgeBaseOf = (url) => (url ?? BRIDGE_URL).replace(/\/check-draft$/, "");
  var pairUrlOf = (url) => `${bridgeBaseOf(url)}/pair`;
  var PAIR_TIMEOUT_MS = 7e4;
  var PAIR_GRANTED_LINE = "Connected. Your drafts will be checked before you send.";
  var PAIR_WINDOW_CLOSED_LINE = "Open Proofaro on this computer, then press Connect again.";
  var PAIR_WAITING_LINE = "Waiting for you to press Allow in the Proofaro app\u2026";
  var PAIR_FAILED_LINES = {
    denied: "Proofaro was not allowed to connect. Press Connect again and choose Allow, or paste the token below.",
    expired: "Proofaro did not get an answer in time. Press Connect again, then choose Allow in the Proofaro app.",
    pending: "Proofaro is already asking. Look for the Allow prompt at the top of the Proofaro window.",
    "rate-limited": "Too many tries in a row. Wait a few minutes, or paste the token below.",
    "no-route": "This Proofaro app is too old for one-click connect. Update it, or paste the token below.",
    unreachable: "Proofaro did not answer. Make sure the app is open on this computer, or paste the token below."
  };
  function pairOutcomeLine(outcome) {
    if (!outcome) return null;
    const kind = typeof outcome === "string" ? outcome : outcome.kind;
    if (kind === "waiting") return PAIR_WAITING_LINE;
    if (kind === "granted") return PAIR_GRANTED_LINE;
    if (kind === "window-closed") return PAIR_WINDOW_CLOSED_LINE;
    return PAIR_FAILED_LINES[kind];
  }
  var PAIR_ERROR_KINDS = {
    "pair-denied": "denied",
    "app-window-closed": "window-closed",
    "pair-pending": "pending",
    "pair-rate-limited": "rate-limited",
    "pair-expired": "expired"
  };
  var pairKindForStatus = (status) => {
    if (status === 403) return "denied";
    if (status === 409) return "pending";
    if (status === 429) return "rate-limited";
    if (status === 408) return "expired";
    if (status === 404) return "no-route";
    return "unreachable";
  };
  async function pairWithApp(deps) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? PAIR_TIMEOUT_MS);
    try {
      const res = await deps.fetchImpl(pairUrlOf(deps.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        signal: controller.signal
      });
      const body = await res.json().catch(() => null);
      if (res.status === 200) {
        return body && typeof body.token === "string" && body.token ? { kind: "granted", token: body.token } : { kind: "unreachable" };
      }
      const fromError = body && typeof body.error === "string" ? PAIR_ERROR_KINDS[body.error] : void 0;
      return { kind: fromError ?? pairKindForStatus(res.status) };
    } catch {
      return { kind: "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function callBridgeFeedback(deps) {
    const res = await postBridge({
      fetchImpl: deps.fetchImpl,
      token: deps.token,
      url: `${bridgeBaseOf(deps.url)}/override-feedback`,
      body: deps.input,
      timeoutMs: deps.timeoutMs ?? PRECOMPUTE_TIMEOUT_MS
    });
    return !("kind" in res) && res.status === 200;
  }
  async function callBridgePromiseAnswer(deps) {
    const res = await postBridge({
      fetchImpl: deps.fetchImpl,
      token: deps.token,
      url: `${bridgeBaseOf(deps.url)}/promise-answer`,
      body: deps.input,
      timeoutMs: deps.timeoutMs ?? PRECOMPUTE_TIMEOUT_MS
    });
    return !("kind" in res) && res.status === 200;
  }
  var PRACTICE_DRAFT = "Hi Maya,\n\nConfirming the renewal at $4,200 a month for 25 seats, with onboarding included, starting January 12. I will send the order form over by Friday.\n\nThanks!";
  var PRACTICE_RESULT_LINE = "That's it. In real emails, Proofaro checks this the moment you press Send.";
  var SENT_CHECK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function shortDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  }
  function ageText(ageDays) {
    if (ageDays === void 0 || ageDays <= 14) return null;
    return `${Math.round(ageDays / 7)} weeks ago`;
  }
  function checkedAgainstLine(result) {
    const m = result.matchedMeeting;
    if (!m) return null;
    if (result.ambiguous && result.alsoChecked) {
      return `Checked against 2 possible meetings: ${m.title} \xB7 ${shortDate(m.date)} and ${result.alsoChecked.title} \xB7 ${shortDate(result.alsoChecked.date)}`;
    }
    const age = ageText(m.ageDays);
    return `Checked against: ${m.title} \xB7 ${shortDate(m.date)}${age ? `, ${age}` : ""}`;
  }
  function alsoPossibleLine(result) {
    if (!result.ambiguous || !result.alsoChecked) return null;
    return `Also possible: ${result.alsoChecked.title} \xB7 ${shortDate(result.alsoChecked.date)}`;
  }
  var WRONG_MEETING_LINE = "Wrong meeting? Open Proofaro in this email to switch.";
  var CHANGED_AFTER_CALL_LINE = "Changed after the call? Update it in Proofaro.";
  function checkedStatusLine(result, activeHigh, activeLow) {
    const m = result.matchedMeeting;
    if (!m || activeHigh > 0) return null;
    const rec = m.record;
    if (rec && rec.kind === "email") {
      return activeLow > 0 ? `\u2713 No conflicts with ${rec.title} \xB7 ${shortDate(rec.date)} (newer than the call) \u2014 ${activeLow} worth a look` : `\u2713 Matches ${rec.title} \xB7 ${shortDate(rec.date)} (newer than the call)`;
    }
    if (rec && rec.kind === "document") {
      return activeLow > 0 ? `\u2713 No conflicts with ${rec.title} \xB7 ${shortDate(rec.date)} \u2014 ${activeLow} worth a look` : `\u2713 Matches ${rec.title} \xB7 ${shortDate(rec.date)}`;
    }
    if (activeLow > 0) return `\u2713 No conflicts with ${m.title} \xB7 ${shortDate(m.date)} \u2014 ${activeLow} worth a look`;
    if (!result.checked) return null;
    const { numbers, dates, promises } = result.checked;
    return `\u2713 Matches ${m.title} \xB7 ${shortDate(m.date)} \u2014 ${numbers} numbers, ${dates} dates, ${promises} promises checked`;
  }
  function sentStatusLine(result, cards, activeHigh) {
    const m = result.matchedMeeting;
    const firstHigh = cards.find((c) => c.state === "open" && c.confidence === "high");
    if (activeHigh > 0 && firstHigh) {
      const recTitle = firstHigh.record?.title ?? m?.title ?? "the meeting";
      return `This email says ${firstHigh.draftValue ?? firstHigh.draftText ?? ""}; ${recTitle} said ${firstHigh.meetingValue ?? firstHigh.meetingText}.`;
    }
    if (!m) return null;
    const rec = m.record;
    return `\u2713 This email matches ${rec ? rec.title : m.title} \xB7 ${shortDate(rec ? rec.date : m.date)}`;
  }
  function quietMatchLine(result) {
    const m = result.matchedMeeting;
    if (!m) return null;
    return `\u2713 Checked against ${m.title}`;
  }
  function recordWhyLine(result, display) {
    const m = result.matchedMeeting;
    if (!m) return null;
    const rec = m.record;
    if (rec && rec.kind !== "meeting") return `Why this record? It's newer than your call on ${shortDate(m.date)}.`;
    if (display === "detailed") return `Why this record? It's the call this email matched, on ${shortDate(m.date)}.`;
    return null;
  }
  var UNCHECKED_SEND_LINE = "Proofaro wasn't running, so this email wasn't checked.";
  function uncheckedSendNotice(decision) {
    return decision.allow && decision.reason === "bridge-unavailable" ? UNCHECKED_SEND_LINE : null;
  }
  var NOT_CONNECTED_SEND_LINE = "Proofaro isn't connected yet, so this email wasn't checked.";
  function notConnectedSendNotice(decision) {
    return decision.allow && decision.reason === "not-paired" ? NOT_CONNECTED_SEND_LINE : null;
  }
  var NO_MATCH_LINES = {
    "no-recipients": "Proofaro couldn't tell who this email is for, so it wasn't checked.",
    "no-meeting-in-window": "No meeting with these people in the last 30 days, so this email wasn't checked.",
    "only-weak": "Proofaro wasn't sure which meeting this email is about, so it wasn't checked. Open Proofaro to pick one."
  };
  function noMatchNoticeFor(reason) {
    return reason ? NO_MATCH_LINES[reason] ?? NO_MATCH_LINES["no-meeting-in-window"] : NO_MATCH_LINES["no-meeting-in-window"];
  }
  function noMatchSendNotice(decision) {
    return decision.allow && decision.reason === "no-meeting" ? noMatchNoticeFor(decision.noMatchReason) : null;
  }
  var SEND_MESSAGE_LIMIT = 500;
  var clip = (s, max) => s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}\u2026`;
  function sendBlockMessage(active, result) {
    const n = active.length;
    const first = active[0];
    const head = result ? checkedAgainstLine(result) : null;
    const count = `Proofaro found ${n} possible ${n === 1 ? "mismatch" : "mismatches"}. `;
    const stamp = first.timestamp ? ` (${first.timestamp})` : "";
    const rec = first.record;
    const said = rec?.kind === "email" || rec?.kind === "document" ? `${rec.title} said` : rec?.kind === "recap" ? "the recap said" : "the meeting said";
    const detail = first.draftText ? `You wrote "${clip(first.draftText, 120)}" \u2014 ${said} "${clip(first.meetingText, 120)}"${stamp}. ` : `${said.charAt(0).toUpperCase()}${said.slice(1)} "${clip(first.meetingText, 140)}"${stamp} \u2014 it is not in your draft. `;
    const more = n > 1 ? `And ${n - 1} more in the Proofaro pane. ` : "";
    const tail = `${CHANGED_AFTER_CALL_LINE} ${WRONG_MEETING_LINE}`;
    const withDetail = [head, count + detail + more, tail].filter(Boolean).join(" ");
    if (withDetail.length <= SEND_MESSAGE_LIMIT) return withDetail;
    const withoutDetail = [head, count + more, tail].filter(Boolean).join(" ");
    if (withoutDetail.length <= SEND_MESSAGE_LIMIT) return withoutDetail;
    return clip(withoutDetail, SEND_MESSAGE_LIMIT);
  }
  var confidenceOf = (m) => m.confidence ?? "low";
  function activeMismatches(result, dismissed, resolved, updated) {
    return result.mismatches.filter((_, i) => !dismissed.has(i) && !resolved.has(i) && !(updated?.has(i) ?? false));
  }
  function activeHighMismatches(result, dismissed, resolved, updated) {
    return activeMismatches(result, dismissed, resolved, updated).filter((m) => confidenceOf(m) === "high");
  }
  function decideFromResult(result, dismissed, resolved, updated) {
    if (!result.matchedMeeting) return { allow: true, reason: "no-meeting", noMatchReason: result.noMatchReason ?? null };
    const blocking = activeHighMismatches(result, dismissed, resolved, updated);
    if (blocking.length) return { allow: false, reason: "mismatches", message: sendBlockMessage(blocking, result), active: blocking.length };
    const standing = activeMismatches(result, dismissed, resolved, updated);
    if (standing.length) {
      return { allow: true, reason: "clean" };
    }
    return { allow: true, reason: result.mismatches.length ? "all-dismissed" : "clean" };
  }
  var SendCheckSession = class {
    deps;
    now;
    entry = null;
    lastFailure = null;
    dismissed = /* @__PURE__ */ new Set();
    resolved = /* @__PURE__ */ new Set();
    /** V3: cards settled by a "Changed after the call" update, by card index, for this draft */
    updated = /* @__PURE__ */ new Map();
    overrideFor = null;
    chosenMeetingId = null;
    /** V4: the last pair attempt's outcome kind, and whether pairing just completed in this session */
    pairKind = null;
    justPaired = false;
    /** W1: the practice run's state — its own entry, never the real draft's cache */
    practiceEntry = null;
    practiceOpen = false;
    /** W4: the standing "Why?" prompt, the snapshot it belongs to, and the switcher request */
    whyPromptState = null;
    whySnapshot = null;
    switcherRequested = false;
    /** v4 Calm mode: the display mode the app last handed us ('detailed' until it says otherwise) */
    displayMode = "detailed";
    /** v4 Calm mode, C2: in Quiet, the Low cards stay hidden until the person opens the link */
    showLow = false;
    /** v4 Precision, PR5: the cards whose "Was this wrong?" the person already tapped, for this draft */
    flagged = /* @__PURE__ */ new Set();
    /** v4 Calm mode, C2: how the standing "Why?" prompt was earned */
    whyVia = null;
    /** Promise Reminders, P6: the standing completion question a final check carried, and the draft it belongs to */
    promiseSuggestionState = null;
    /** the last snapshot any public method saw — dismiss() carries no snapshot, but its "Why?" needs the recipients */
    lastSnapshot = null;
    lastFingerprint = null;
    lastAudienceKey = null;
    precomputeTimer = null;
    constructor(deps) {
      this.deps = deps;
      this.now = deps.now ?? Date.now;
    }
    /**
     * A different draft (addressees, subject or new text changed) starts with a clean
     * slate for dismissals, fixes, updates and the override — but the meeting CHOICE
     * is keyed to the audience alone (M14/J3): it survives body and subject edits and
     * resets only when the recipients change.
     */
    syncDraft(fingerprint, audienceKey) {
      if (fingerprint !== this.lastFingerprint) {
        this.lastFingerprint = fingerprint;
        this.dismissed = /* @__PURE__ */ new Set();
        this.resolved = /* @__PURE__ */ new Set();
        this.updated = /* @__PURE__ */ new Map();
        this.overrideFor = null;
        this.showLow = false;
        this.flagged = /* @__PURE__ */ new Set();
        this.whyVia = null;
      }
      if (audienceKey !== this.lastAudienceKey) {
        this.lastAudienceKey = audienceKey;
        this.chosenMeetingId = null;
      }
    }
    syncSnapshot(snapshot) {
      this.lastSnapshot = snapshot;
      this.syncDraft(fingerprintOf(snapshot), audienceKeyOf(snapshot));
    }
    async runCheck(snapshot, timeoutMs, opts) {
      const outcome = await callBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        input: inputFor(snapshot, this.chosenMeetingId ?? void 0, opts),
        timeoutMs,
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      if (outcome.kind === "ok") {
        this.entry = { fingerprint: fingerprintOf(snapshot), result: outcome.result, at: this.now(), mode: opts?.mode ?? "send" };
        this.displayMode = outcome.result.display ?? "detailed";
        if (outcome.result.promiseSuggestion) {
          this.promiseSuggestionState = { ...outcome.result.promiseSuggestion, fingerprint: fingerprintOf(snapshot) };
        }
        this.lastFailure = null;
        this.deps.clearUncheckedSend?.();
        this.deps.clearNotConnectedSend?.();
        if (outcome.result.matchedMeeting) this.deps.clearNoMatchSend?.();
      } else if (outcome.kind !== "no-token") {
        this.lastFailure = outcome.kind;
      }
      return outcome;
    }
    /** pre-compute as the draft changes, debounced — by send time the answer is already here */
    schedulePrecompute(snapshot) {
      this.syncSnapshot(snapshot);
      if (this.precomputeTimer) clearTimeout(this.precomputeTimer);
      this.precomputeTimer = setTimeout(() => {
        this.precomputeTimer = null;
        void this.runCheck(snapshot, PRECOMPUTE_TIMEOUT_MS);
      }, PRECOMPUTE_DEBOUNCE_MS);
    }
    /** run a check now (the pane opening, a meeting switch) and keep the result */
    async checkNow(snapshot) {
      this.syncSnapshot(snapshot);
      return this.runCheck(snapshot, PRECOMPUTE_TIMEOUT_MS);
    }
    /** the meeting switcher: re-run against the chosen candidate; its cards replace the old ones */
    async switchMeeting(meetingId, snapshot) {
      this.syncSnapshot(snapshot);
      this.chosenMeetingId = meetingId;
      this.switcherRequested = false;
      this.dismissed = /* @__PURE__ */ new Set();
      this.resolved = /* @__PURE__ */ new Set();
      this.updated = /* @__PURE__ */ new Map();
      const outcome = await this.runCheck(snapshot, PRECOMPUTE_TIMEOUT_MS);
      if (snapshot.threadId) await this.postThreadLock(snapshot.threadId, meetingId);
      return outcome;
    }
    /** "Not a mismatch": this card stops counting against the send — and earns the W4 "Why?" prompt */
    dismiss(index) {
      this.dismissed.add(index);
      this.persistClearance();
      this.noteWhy(index, "not-a-mismatch");
    }
    /** W4: remember the override context — the checked meeting and the card it was about */
    noteWhy(cardIndex, via) {
      const entry = this.entry;
      const meetingId = entry?.result.matchedMeeting?.id;
      if (!entry || !meetingId || !entry.result.mismatches[cardIndex]) return;
      this.whyPromptState = { meetingId, cardIndex };
      this.whyVia = via;
      this.whySnapshot = this.lastSnapshot;
    }
    /** v4 Calm mode, C2: open the "{k} to look at" link — the Low cards show */
    revealLow() {
      this.showLow = true;
    }
    /** POST /thread-lock through the same token plumbing; true only when the app saved it */
    async postThreadLock(threadId, meetingId) {
      const res = await postBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        url: `${bridgeBaseOf(this.deps.url)}/thread-lock`,
        body: { threadId, meetingId },
        timeoutMs: PRECOMPUTE_TIMEOUT_MS
      });
      return !("kind" in res) && res.status === 200;
    }
    /**
     * PR2: the person's "✓ Yes" to the thread question — lock this thread to the
     * meeting the check proposed. The result's thread state follows at once, so
     * the panel swaps the question for the locked line without a re-check.
     */
    async acceptThread() {
      const entry = this.entry;
      const threadId = this.lastSnapshot?.threadId;
      const meetingId = entry?.result.thread?.meetingId;
      if (!entry || !threadId || !meetingId || entry.result.thread?.state !== "ask") return false;
      const ok = await this.postThreadLock(threadId, meetingId);
      if (ok) entry.result.thread = { state: "locked", meetingId };
      return ok;
    }
    /**
     * PR5: one tap on a card's "Was this wrong?" — counted by the app as the
     * (flag type, condition) pair, never content. True when the app counted it;
     * the card then reads "Thanks — noted."
     */
    async flagWrong(index) {
      const entry = this.entry;
      const m = entry?.result.mismatches[index];
      if (!entry || !m || this.flagged.has(index)) return false;
      const type = m.flagType ?? (m.type === "date" ? "date" : m.type === "amount" ? "amount" : "promise");
      const res = await postBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        url: `${bridgeBaseOf(this.deps.url)}/flag-wrong`,
        body: { type, condition: m.condition ?? "certain" },
        timeoutMs: PRECOMPUTE_TIMEOUT_MS
      });
      if ("kind" in res || res.status !== 200) return false;
      this.flagged.add(index);
      return true;
    }
    /** "Fix it" applied: this card is settled */
    markResolved(index) {
      this.resolved.add(index);
    }
    /**
     * V3, "Changed after the call": save the agreed update in the app — the meeting's
     * value becomes the draft's value from now on — and settle this card with it.
     * False when the card cannot carry an update (a value is unknown) or the app did
     * not save it; the card then stays open and the pane says so.
     */
    async applyAgreedUpdate(index, snapshot) {
      this.syncSnapshot(snapshot);
      const entry = this.entry && this.entry.fingerprint === fingerprintOf(snapshot) ? this.entry : null;
      const m = entry?.result.mismatches[index];
      if (!entry || !m) return false;
      const meetingId = m.meetingId ?? entry.result.matchedMeeting?.id;
      if (!meetingId || m.draftValue == null || m.meetingValue == null) return false;
      const res = await postBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        url: `${bridgeBaseOf(this.deps.url)}/agreed-update`,
        body: { meetingId, type: m.type === "missing" ? "statement" : m.type, oldValue: m.meetingValue, newValue: m.draftValue },
        timeoutMs: PRECOMPUTE_TIMEOUT_MS
      });
      if ("kind" in res || res.status !== 200) return false;
      const saved = res.body;
      if (!saved || typeof saved.id !== "string") return false;
      this.updated.set(index, { id: saved.id, oldValue: m.meetingValue, newValue: m.draftValue });
      return true;
    }
    /** V3: take an agreed update back — the old behaviour returns, the card reopens */
    async undoAgreedUpdate(index) {
      const u = this.updated.get(index);
      if (!u) return false;
      const res = await postBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        url: `${bridgeBaseOf(this.deps.url)}/agreed-update-undo`,
        body: { id: u.id },
        timeoutMs: PRECOMPUTE_TIMEOUT_MS
      });
      if ("kind" in res || res.status !== 200) return false;
      this.updated.delete(index);
      return true;
    }
    /** "Send anyway": the person's word for this exact draft — the send goes, and a programmatic resend is not held again */
    sendAnyway(snapshot) {
      this.syncSnapshot(snapshot);
      this.overrideFor = fingerprintOf(snapshot);
      this.persistClearance();
      const fingerprint = fingerprintOf(snapshot);
      const entry = this.entry && this.entry.fingerprint === fingerprint ? this.entry : null;
      if (entry) {
        const updatedIdx = new Set(this.updated.keys());
        const firstActive = entry.result.mismatches.findIndex((_, i) => !this.dismissed.has(i) && !this.resolved.has(i) && !updatedIdx.has(i));
        if (firstActive >= 0) this.noteWhy(firstActive, "send-anyway");
      }
    }
    /* — V4: one-click pairing, from the needs-pairing view — */
    /**
     * Press "Connect to Proofaro": ask the app for the token (pairWithApp). On
     * 'granted' the token is persisted through the SAME storage the paste path
     * uses (the savePairedToken dep), and pairing is marked just-completed —
     * which is what offers the W1 practice card next.
     */
    async connect() {
      this.pairKind = "waiting";
      const outcome = await pairWithApp({
        fetchImpl: this.deps.fetchImpl,
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      this.pairKind = outcome.kind;
      if (outcome.kind === "granted") {
        this.justPaired = true;
        this.deps.savePairedToken?.(outcome.token);
      }
      return outcome;
    }
    /* — W1: the practice catch — */
    /**
     * Run the practice check: the (possibly edited) practice draft against the
     * sample meeting, mode 'practice' — never final, never tallied, and its result
     * lives apart from the real draft's cache. A finished run marks the practice
     * seen: the card's first offer is over, and it reopens only from its entry.
     */
    async checkPractice(draftText) {
      const outcome = await callBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        input: { draftText, recipients: [], mode: "practice" },
        timeoutMs: PRECOMPUTE_TIMEOUT_MS,
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      if (outcome.kind === "ok") {
        this.practiceEntry = { draftText, result: outcome.result };
        this.practiceOpen = true;
        this.deps.markPracticeSeen?.();
      }
      return outcome;
    }
    /** reopen the practice card from its menu entry — any number of times (P4) */
    openPractice() {
      this.practiceOpen = true;
    }
    /** close the practice card without running it */
    closePractice() {
      this.practiceOpen = false;
    }
    /* — W6: check an email after sending — */
    /**
     * Check a sent email now: mode 'sent', and final — each deliberate check is
     * tallied by the app, the way a send decision is. The result lands in the
     * usual entry, so the pane model renders it with its cards and corrections.
     */
    async checkSentNow(snapshot) {
      this.syncSnapshot(snapshot);
      return this.runCheck(snapshot, PRECOMPUTE_TIMEOUT_MS, { final: true, mode: "sent" });
    }
    /* — W4: answering "Why?" — */
    /** the standing "Why?" prompt, or null */
    get whyPrompt() {
      return this.whyPromptState;
    }
    /** dismiss the "Why?" without answering: nothing is sent, nothing is saved (P24) */
    dismissWhy() {
      this.whyPromptState = null;
    }
    /**
     * Answer the "Why?" for the remembered card:
     *  - 'changed' routes through the V3 agreed-update flow for that card;
     *  - 'wrong-meeting' posts the feedback and asks the pane to open the switcher
     *    (the chosen meeting is cleared, so the panel shows the candidate list);
     *  - 'not-a-mismatch' posts the feedback with that card's own values.
     * True when the app took it; the prompt clears only then.
     */
    async answerWhy(kind, snapshot) {
      const prompt = this.whyPromptState;
      if (!prompt) return false;
      const snap = snapshot ?? this.whySnapshot ?? this.lastSnapshot;
      if (kind === "changed") {
        if (!snap) return false;
        const ok2 = await this.applyAgreedUpdate(prompt.cardIndex, snap);
        if (ok2) this.whyPromptState = null;
        return ok2;
      }
      if (!snap) return false;
      if (kind === "wrong-meeting") {
        const ok2 = await callBridgeFeedback({
          fetchImpl: this.deps.fetchImpl,
          token: this.deps.token(),
          input: { meetingId: prompt.meetingId, kind: "wrong-meeting", recipients: snap.recipients },
          ...this.deps.url ? { url: this.deps.url } : {}
        });
        if (!ok2) return false;
        this.chosenMeetingId = null;
        this.switcherRequested = true;
        this.whyPromptState = null;
        return true;
      }
      const card = this.entry?.result.mismatches[prompt.cardIndex];
      if (!card) return false;
      const ok = await callBridgeFeedback({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        input: {
          meetingId: prompt.meetingId,
          kind: "not-a-mismatch",
          recipients: snap.recipients,
          type: card.type,
          draftValue: card.draftValue ?? null,
          meetingValue: card.meetingValue ?? null
        },
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      if (ok) this.whyPromptState = null;
      return ok;
    }
    /* — Promise Reminders, P6: answering the completion question — */
    /** dismiss the question without answering: nothing is sent; the app may ask again on a later send */
    dismissPromise() {
      this.promiseSuggestionState = null;
    }
    /**
     * Answer the completion question: the answer crosses to the app, which retires the
     * question for that promise either way — and marks it done only on "yes", the person's
     * own tap. True when the app took it; the question clears only then.
     */
    async answerPromise(yes) {
      const suggestion = this.promiseSuggestionState;
      if (!suggestion) return false;
      const ok = await callBridgePromiseAnswer({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        input: { promiseId: suggestion.promiseId, yes },
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      if (ok) this.promiseSuggestionState = null;
      return ok;
    }
    persistClearance() {
      if (!this.deps.saveClearance || !this.lastFingerprint) return;
      this.deps.saveClearance({
        fingerprint: this.lastFingerprint,
        override: this.overrideFor === this.lastFingerprint,
        dismissed: [...this.dismissed]
      });
    }
    /** the on-send decision: fresh cache, else a budgeted check; every failure allows */
    async decideSend(snapshot) {
      const fingerprint = fingerprintOf(snapshot);
      this.syncSnapshot(snapshot);
      if (this.overrideFor === fingerprint) return { allow: true, reason: "user-override" };
      const clearance = this.deps.clearance?.() ?? null;
      const cleared = clearance && clearance.fingerprint === fingerprint ? clearance : null;
      if (cleared?.override) return { allow: true, reason: "user-override" };
      const dismissed = cleared ? /* @__PURE__ */ new Set([...this.dismissed, ...cleared.dismissed]) : this.dismissed;
      if (!this.deps.token()) {
        this.deps.recordNotConnectedSend?.();
        return { allow: true, reason: "not-paired" };
      }
      if (this.entry && this.entry.fingerprint === fingerprint && this.now() - this.entry.at < CACHE_FRESH_MS) {
        void this.echoFinal(snapshot);
        const decision2 = decideFromResult(this.entry.result, dismissed, this.resolved, new Set(this.updated.keys()));
        if (decision2.allow && decision2.reason === "no-meeting") this.deps.recordNoMatchSend?.(decision2.noMatchReason);
        return decision2;
      }
      const outcome = await this.runCheck(snapshot, SEND_BUDGET_MS, { final: true });
      if (outcome.kind === "no-token") {
        this.deps.recordNotConnectedSend?.();
        return { allow: true, reason: "not-paired" };
      }
      if (outcome.kind !== "ok") {
        this.deps.recordUncheckedSend?.();
        return { allow: true, reason: "bridge-unavailable" };
      }
      const decision = decideFromResult(outcome.result, dismissed, this.resolved, new Set(this.updated.keys()));
      if (decision.allow && decision.reason === "no-meeting") this.deps.recordNoMatchSend?.(decision.noMatchReason);
      return decision;
    }
    /** the V2 tally echo for a cache-hit send: a final-flagged call whose result is deliberately unused */
    async echoFinal(snapshot) {
      try {
        await callBridge({
          fetchImpl: this.deps.fetchImpl,
          token: this.deps.token(),
          input: inputFor(snapshot, this.chosenMeetingId ?? void 0, { final: true }),
          timeoutMs: PRECOMPUTE_TIMEOUT_MS,
          ...this.deps.url ? { url: this.deps.url } : {}
        });
      } catch {
      }
    }
    /** a result's mismatches as pane cards, against the given settled-state sets */
    cardsFor(result, settled) {
      return result.mismatches.map((m, i) => {
        const update = settled.updated.get(i) ?? null;
        return {
          index: i,
          type: m.type,
          draftText: m.draftText,
          meetingText: m.meetingText,
          timestamp: m.timestamp,
          fix: m.fix,
          canFix: m.fix !== null && m.draftText !== null,
          state: update ? "updated" : settled.resolved.has(i) ? "resolved" : settled.dismissed.has(i) ? "dismissed" : "open",
          meetingId: m.meetingId ? m.meetingId : result.matchedMeeting?.id ?? null,
          source: m.source ?? "ledger",
          confidence: confidenceOf(m),
          draftValue: m.draftValue ?? null,
          meetingValue: m.meetingValue ?? null,
          alsoSaid: m.alsoSaid ?? null,
          updateable: !update && m.draftValue != null && m.meetingValue != null && (m.meetingId ? m.meetingId : result.matchedMeeting?.id) != null,
          update: update ? { oldValue: update.oldValue, newValue: update.newValue } : null,
          correction: m.correction ?? null,
          record: m.record ?? null,
          item: m.item ?? null,
          lowReason: m.lowReason ?? null,
          flagType: m.flagType ?? null,
          condition: m.condition ?? null,
          flagged: this.flagged.has(i)
        };
      });
    }
    /** W1: the practice card's model — offered when paired AND (just paired OR never completed OR reopened) */
    practiceModel(paired) {
      if (!paired) return null;
      const seen = this.deps.practiceSeen ? this.deps.practiceSeen() : true;
      const visible = this.practiceOpen || this.justPaired || !seen;
      const entry = this.practiceEntry;
      if (!entry) {
        return { visible, draftText: PRACTICE_DRAFT, statusLine: null, cards: [], resultLine: null };
      }
      const none = /* @__PURE__ */ new Set();
      const noUpdates = /* @__PURE__ */ new Map();
      const activeHigh = entry.result.mismatches.filter((m) => confidenceOf(m) === "high").length;
      const activeLow = entry.result.mismatches.length - activeHigh;
      return {
        visible,
        draftText: entry.draftText,
        statusLine: checkedStatusLine(entry.result, activeHigh, activeLow),
        cards: this.cardsFor(entry.result, { dismissed: none, resolved: none, updated: noUpdates }),
        resultLine: PRACTICE_RESULT_LINE
      };
    }
    /** what the task pane shows for this draft right now */
    paneModel(snapshot) {
      const fingerprint = fingerprintOf(snapshot);
      this.syncSnapshot(snapshot);
      const notes = [];
      if (snapshot.hasAttachments) notes.push("Attachments are not checked.");
      const empty = { meeting: null, header: null, alsoPossible: null, statusLine: null, candidates: [], cards: [], activeCount: 0, lowCount: 0 };
      const tail = {
        pairLine: pairOutcomeLine(this.pairKind),
        justPaired: this.justPaired,
        practice: this.practiceModel(!!this.deps.token()),
        // C2: in Quiet the "Why?" prompt shows only after a Send anyway; in
        // Detailed it also follows a "Not a mismatch"
        whyPrompt: this.displayMode === "detailed" || this.whyVia === "send-anyway" ? this.whyPromptState : null,
        promiseSuggestion: this.promiseSuggestionState && this.promiseSuggestionState.fingerprint === fingerprint ? { promiseId: this.promiseSuggestionState.promiseId, question: this.promiseSuggestionState.question } : null,
        openSwitcher: this.switcherRequested,
        display: this.displayMode,
        lowHidden: 0,
        recordLine: null,
        threadLocked: false,
        threadAsk: null,
        whyVia: this.whyVia
      };
      if (!this.deps.token()) return { state: "needs-pairing", ...empty, notes, ...tail };
      const entry = this.entry && this.entry.fingerprint === fingerprint ? this.entry : null;
      if (!entry) {
        const down = this.lastFailure === "unreachable" || this.lastFailure === "timeout" || this.lastFailure === "error";
        if (this.lastFailure === "unauthorized") {
          return { state: "not-paired-token-rejected", ...empty, notes: [...notes, "The app did not accept the paired token. Paste the current one from Proofaro Settings \u2192 Send-Time Check."], ...tail };
        }
        return {
          state: down ? "bridge-down" : "unknown",
          ...empty,
          notes: [...notes, ...down ? ["Proofaro is not reachable on this computer \u2014 this draft will send unchecked."] : ["Not checked yet."]],
          ...tail
        };
      }
      const { result } = entry;
      const updatedIdx = new Set(this.updated.keys());
      const candidates = result.candidates.map((c) => ({
        id: c.id,
        title: c.title,
        date: c.date,
        strength: c.strength ?? null,
        reason: c.reason ?? null,
        selected: c.id === (this.chosenMeetingId ?? result.candidates[0]?.id)
      }));
      if (!result.matchedMeeting) {
        if (result.mismatches.length) {
          const allDocCards = this.cardsFor(result, { dismissed: this.dismissed, resolved: this.resolved, updated: this.updated });
          const docHigh = activeHighMismatches(result, this.dismissed, this.resolved, updatedIdx).length;
          const docLow = activeMismatches(result, this.dismissed, this.resolved, updatedIdx).filter((m) => confidenceOf(m) === "low").length;
          const display2 = result.display ?? this.displayMode;
          const docLowHidden = display2 === "quiet" && !this.showLow ? allDocCards.filter((c) => c.state === "open" && c.confidence === "low").length : 0;
          const docCards = docLowHidden ? allDocCards.filter((c) => !(c.state === "open" && c.confidence === "low")) : allDocCards;
          return {
            state: docHigh ? "mismatches" : "clean",
            ...empty,
            candidates,
            cards: docCards,
            activeCount: docHigh,
            lowCount: docLow,
            statusLine: entry.mode === "sent" ? sentStatusLine(result, docCards, docHigh) : null,
            notes,
            ...tail,
            display: display2,
            lowHidden: docLowHidden
          };
        }
        return {
          state: "no-meeting",
          ...empty,
          candidates,
          notes: [...notes, noMatchNoticeFor(result.noMatchReason)],
          ...tail
        };
      }
      const allCards = this.cardsFor(result, { dismissed: this.dismissed, resolved: this.resolved, updated: this.updated });
      const activeHigh = activeHighMismatches(result, this.dismissed, this.resolved, updatedIdx).length;
      const activeLow = activeMismatches(result, this.dismissed, this.resolved, updatedIdx).filter((m) => confidenceOf(m) === "low").length;
      const display = result.display ?? this.displayMode;
      const lowHidden = display === "quiet" && !this.showLow ? allCards.filter((c) => c.state === "open" && c.confidence === "low").length : 0;
      const cards = lowHidden ? allCards.filter((c) => !(c.state === "open" && c.confidence === "low")) : allCards;
      return {
        state: activeHigh ? "mismatches" : "clean",
        meeting: result.matchedMeeting,
        header: checkedAgainstLine(result),
        alsoPossible: alsoPossibleLine(result),
        statusLine: entry.mode === "sent" ? sentStatusLine(result, cards, activeHigh) : display === "quiet" ? activeHigh ? null : quietMatchLine(result) : checkedStatusLine(result, activeHigh, activeLow),
        candidates,
        cards,
        activeCount: activeHigh,
        lowCount: activeLow,
        notes,
        ...tail,
        display,
        lowHidden,
        // the practice card never sits under a real catch: it waits until no High stands
        // (the menu's "Practice catch" still opens it on purpose)
        practice: activeHigh && tail.practice && !this.practiceOpen ? { ...tail.practice, visible: false } : tail.practice,
        recordLine: recordWhyLine(result, display),
        threadLocked: result.thread?.state === "locked",
        threadAsk: result.thread?.state === "ask" && result.matchedMeeting ? { meetingId: result.thread.meetingId, title: result.matchedMeeting.title, date: result.matchedMeeting.date } : null
      };
    }
  };

  // src/office.ts
  var TOKEN_KEY = "proofaroBridgeToken";
  var CLEARANCE_KEY = "proofaroSendClearance";
  var UNCHECKED_KEY = "proofaroUncheckedSend";
  var NOT_CONNECTED_KEY = "proofaroNotConnectedSend";
  var NO_MATCH_KEY = "proofaroNoMatchSend";
  function getPairedToken() {
    try {
      const v = Office.context.roamingSettings.get(TOKEN_KEY);
      return typeof v === "string" && v.trim() ? v.trim() : null;
    } catch {
      return null;
    }
  }
  function getClearance() {
    try {
      const v = Office.context.roamingSettings.get(CLEARANCE_KEY);
      if (v && typeof v.fingerprint === "string" && typeof v.override === "boolean" && Array.isArray(v.dismissed)) {
        return { fingerprint: v.fingerprint, override: v.override, dismissed: v.dismissed.filter((n) => typeof n === "number") };
      }
    } catch {
    }
    return null;
  }
  function saveClearance(clearance) {
    try {
      Office.context.roamingSettings.set(CLEARANCE_KEY, clearance);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function markUncheckedSend() {
    try {
      Office.context.roamingSettings.set(UNCHECKED_KEY, Date.now());
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function clearUncheckedSend() {
    try {
      Office.context.roamingSettings.set(UNCHECKED_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function markNotConnectedSend() {
    try {
      Office.context.roamingSettings.set(NOT_CONNECTED_KEY, Date.now());
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function clearNotConnectedSend() {
    try {
      Office.context.roamingSettings.set(NOT_CONNECTED_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function markNoMatchSend(reason) {
    try {
      Office.context.roamingSettings.set(NO_MATCH_KEY, { reason, at: Date.now() });
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function clearNoMatchSend() {
    try {
      Office.context.roamingSettings.set(NO_MATCH_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function showUncheckedNotification(line) {
    try {
      const messages = Office.context.mailbox.item.notificationMessages;
      if (!messages || typeof messages.addAsync !== "function") return;
      messages.addAsync("proofaroUncheckedSend", {
        type: "informationalMessage",
        message: line,
        icon: "proofaro.icon.16",
        persistent: false
      });
    } catch {
    }
  }
  var formatRecipient = (r) => r.displayName && r.displayName !== r.emailAddress ? `${r.displayName} <${r.emailAddress}>` : r.emailAddress;
  function getRecipients(field) {
    return new Promise((resolve) => {
      try {
        field.getAsync((r) => resolve(r.status === Office.AsyncResultStatus.Succeeded && Array.isArray(r.value) ? r.value.map(formatRecipient) : []));
      } catch {
        resolve([]);
      }
    });
  }
  function getText(get) {
    return new Promise((resolve) => {
      try {
        get((r) => resolve(r.status === Office.AsyncResultStatus.Succeeded && typeof r.value === "string" ? r.value : ""));
      } catch {
        resolve("");
      }
    });
  }
  async function readSnapshot() {
    const item = Office.context.mailbox.item;
    const [to, cc, subject, bodyText] = await Promise.all([
      getRecipients(item.to),
      getRecipients(item.cc),
      getText((cb) => item.subject.getAsync(cb)),
      getText((cb) => item.body.getAsync(Office.CoercionType.Text, cb))
    ]);
    let sender;
    try {
      const email = Office.context.mailbox.userProfile?.emailAddress;
      if (typeof email === "string" && email.trim()) sender = email.trim();
    } catch {
    }
    let threadId;
    try {
      const cid = item.conversationId;
      if (typeof cid === "string" && cid.trim()) threadId = cid.trim();
    } catch {
    }
    return {
      bodyText,
      recipients: to,
      ccRecipients: cc,
      subject,
      hasAttachments: Array.isArray(item.attachments) ? item.attachments.length > 0 : false,
      ...sender ? { sender } : {},
      ...threadId ? { threadId } : {}
    };
  }
  function completeSendEvent(event, decision) {
    if (decision.allow) event.completed({ allowEvent: true });
    else event.completed({ allowEvent: false, errorMessage: decision.message });
  }
  var browserFetch = (url, init) => fetch(url, init);

  // src/events.ts
  var session = new SendCheckSession({
    token: getPairedToken,
    fetchImpl: browserFetch,
    clearance: getClearance,
    saveClearance,
    recordUncheckedSend: markUncheckedSend,
    clearUncheckedSend,
    recordNotConnectedSend: markNotConnectedSend,
    clearNotConnectedSend,
    recordNoMatchSend: markNoMatchSend,
    clearNoMatchSend
  });
  async function onMessageSend(event) {
    try {
      const snapshot = await readSnapshot();
      const decision = await session.decideSend(snapshot);
      const line = uncheckedSendNotice(decision) ?? notConnectedSendNotice(decision) ?? noMatchSendNotice(decision);
      if (line) showUncheckedNotification(line);
      completeSendEvent(event, decision);
    } catch {
      try {
        event.completed({ allowEvent: true });
      } catch {
      }
    }
  }
  Office.onReady(() => {
    Office.actions.associate("onMessageSend", onMessageSend);
  });
  globalThis.onMessageSend = onMessageSend;
})();
