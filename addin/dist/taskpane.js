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
  function fingerprintOf(snapshot2) {
    const recipients = [...snapshot2.recipients, ...snapshot2.ccRecipients ?? []].map((r) => r.trim().toLowerCase()).sort().join("|");
    return hashText(`${recipients}
${snapshot2.subject.trim()}
${stripQuotedHistory(snapshot2.bodyText)}`);
  }
  function audienceKeyOf(snapshot2) {
    return hashText([...snapshot2.recipients, ...snapshot2.ccRecipients ?? []].map((r) => r.trim().toLowerCase()).sort().join("|"));
  }
  function inputFor(snapshot2, meetingId, opts) {
    const sender = snapshot2.sender?.trim();
    const quotedHistory = parseQuotedHistory(snapshot2.bodyText);
    return {
      draftText: stripQuotedHistory(snapshot2.bodyText),
      recipients: snapshot2.recipients,
      ...snapshot2.ccRecipients?.length ? { ccRecipients: snapshot2.ccRecipients } : {},
      subject: snapshot2.subject,
      ...meetingId ? { meetingId } : {},
      ...sender ? { sender } : {},
      ...opts?.final ? { final: true } : {},
      ...opts?.mode ? { mode: opts.mode } : {},
      ...quotedHistory.length ? { quotedHistory } : {},
      ...snapshot2.threadId ? { threadId: snapshot2.threadId } : {}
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
  var PRACTICE_TITLE = "Try it: your first catch";
  var PRACTICE_BODY = "Here's a practice email with one mistake in it. Press Try Send and see what Proofaro does.";
  var PRACTICE_BUTTON = "Try Send";
  var PRACTICE_RESULT_LINE = "That's it. In real emails, Proofaro checks this the moment you press Send.";
  var PRACTICE_ENTRY = "Practice catch";
  var WHY_QUESTION = "Why? (optional)";
  var WHY_BUTTONS = { changed: "Changed after the call", wrongMeeting: "Wrong meeting", notAMismatch: "Not a mismatch" };
  var CHECK_SENT_BUTTON = "Check this sent email";
  var SENT_TOO_OLD_LINE = "This email is too old to check \u2014 Proofaro matches meetings from the last 30 days.";
  var DRAFT_CORRECTION_BUTTON = "Draft a correction";
  var SENT_CHECK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
  function sentCheckAge(sentAtIso, now) {
    const t = new Date(sentAtIso).getTime();
    if (Number.isNaN(t)) return "too-old";
    return now - t <= SENT_CHECK_MAX_AGE_MS ? "ok" : "too-old";
  }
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
  function threadLockedLine(result) {
    const m = result.matchedMeeting;
    if (!m || result.thread?.state !== "locked") return null;
    return `Checked against ${m.title} (this thread)`;
  }
  function threadAskLine(title, date) {
    return `Is this about ${title} \xB7 ${shortDate(date)}?`;
  }
  var THREAD_ASK_YES = "\u2713 Yes";
  var THREAD_ASK_CHANGE = "Change";
  function recordWhyLine(result, display) {
    const m = result.matchedMeeting;
    if (!m) return null;
    const rec = m.record;
    if (rec && rec.kind !== "meeting") return `Why this record? It's newer than your call on ${shortDate(m.date)}.`;
    if (display === "detailed") return `Why this record? It's the call this email matched, on ${shortDate(m.date)}.`;
    return null;
  }
  function itemLineFor(card) {
    if (!card.item) return null;
    const written = card.draftValue ?? card.draftText;
    if (written == null) return null;
    const rec = card.record;
    const label = !rec || rec.kind === "meeting" ? "the call" : rec.kind === "confirmed" ? "the confirmed terms" : rec.kind === "recap" ? "the recap" : rec.kind === "update" ? "the update" : rec.title;
    const verb = rec?.kind === "confirmed" ? "say" : "says";
    return `${card.item}: you wrote ${written}; ${label} ${verb} ${card.meetingValue ?? card.meetingText}`;
  }
  var CARD_KIND = { amount: "Amount", date: "Date", missing: "Missing from your draft" };
  function cardHeadingFor(card) {
    const kind = CARD_KIND[card.type];
    if (kind) return kind;
    const item = card.item?.trim();
    if (item && item.length <= 32) return item.charAt(0).toUpperCase() + item.slice(1);
    return "Detail";
  }
  var FLAG_WRONG_BUTTON = "Was this wrong?";
  var FLAG_WRONG_THANKS = "Thanks \u2014 noted.";
  var lowLinkText = (k) => `${k} more worth a look`;
  var UNCHECKED_SEND_LINE = "Proofaro wasn't running, so this email wasn't checked.";
  var NOT_CONNECTED_SEND_LINE = "Proofaro isn't connected yet, so this email wasn't checked.";
  var NO_MATCH_LINES = {
    "no-recipients": "Proofaro couldn't tell who this email is for, so it wasn't checked.",
    "no-meeting-in-window": "No meeting with these people in the last 30 days, so this email wasn't checked.",
    "only-weak": "Proofaro wasn't sure which meeting this email is about, so it wasn't checked. Open Proofaro to pick one."
  };
  function noMatchNoticeFor(reason) {
    return reason ? NO_MATCH_LINES[reason] ?? NO_MATCH_LINES["no-meeting-in-window"] : NO_MATCH_LINES["no-meeting-in-window"];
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
  function applyFixToBody(bodyText, mismatch) {
    if (!mismatch.fix || !mismatch.draftText) return null;
    const at = bodyText.indexOf(mismatch.draftText);
    if (at >= 0) return bodyText.slice(0, at) + mismatch.fix + bodyText.slice(at + mismatch.draftText.length);
    const normalised = bodyText.replace(/\r\n?/g, "\n");
    const atN = normalised.indexOf(mismatch.draftText);
    if (atN >= 0) return normalised.slice(0, atN) + mismatch.fix + normalised.slice(atN + mismatch.draftText.length);
    return null;
  }
  function cardSourceLine(card) {
    const rec = card.record;
    const stamp = card.timestamp ? ` (${card.timestamp})` : "";
    if (rec?.kind === "email") return `${rec.title} on ${shortDate(rec.date)} said: "${card.meetingText}"`;
    if (rec?.kind === "document") return `${rec.title} (approved ${shortDate(rec.date)}) says: "${card.meetingText}"`;
    if (rec?.kind === "recap") return `The recap said: "${card.meetingText}"${stamp}`;
    if (rec?.kind === "confirmed") return `The confirmed terms say: "${card.meetingText}"${stamp}`;
    return `The meeting said: "${card.meetingText}"${stamp}`;
  }
  function alsoSaidLine(card) {
    return card.alsoSaid ? `The call also mentions ${card.alsoSaid}. This card uses the figure that was agreed.` : null;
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
    syncSnapshot(snapshot2) {
      this.lastSnapshot = snapshot2;
      this.syncDraft(fingerprintOf(snapshot2), audienceKeyOf(snapshot2));
    }
    async runCheck(snapshot2, timeoutMs, opts) {
      const outcome = await callBridge({
        fetchImpl: this.deps.fetchImpl,
        token: this.deps.token(),
        input: inputFor(snapshot2, this.chosenMeetingId ?? void 0, opts),
        timeoutMs,
        ...this.deps.url ? { url: this.deps.url } : {}
      });
      if (outcome.kind === "ok") {
        this.entry = { fingerprint: fingerprintOf(snapshot2), result: outcome.result, at: this.now(), mode: opts?.mode ?? "send" };
        this.displayMode = outcome.result.display ?? "detailed";
        if (outcome.result.promiseSuggestion) {
          this.promiseSuggestionState = { ...outcome.result.promiseSuggestion, fingerprint: fingerprintOf(snapshot2) };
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
    schedulePrecompute(snapshot2) {
      this.syncSnapshot(snapshot2);
      if (this.precomputeTimer) clearTimeout(this.precomputeTimer);
      this.precomputeTimer = setTimeout(() => {
        this.precomputeTimer = null;
        void this.runCheck(snapshot2, PRECOMPUTE_TIMEOUT_MS);
      }, PRECOMPUTE_DEBOUNCE_MS);
    }
    /** run a check now (the pane opening, a meeting switch) and keep the result */
    async checkNow(snapshot2) {
      this.syncSnapshot(snapshot2);
      return this.runCheck(snapshot2, PRECOMPUTE_TIMEOUT_MS);
    }
    /** the meeting switcher: re-run against the chosen candidate; its cards replace the old ones */
    async switchMeeting(meetingId, snapshot2) {
      this.syncSnapshot(snapshot2);
      this.chosenMeetingId = meetingId;
      this.switcherRequested = false;
      this.dismissed = /* @__PURE__ */ new Set();
      this.resolved = /* @__PURE__ */ new Set();
      this.updated = /* @__PURE__ */ new Map();
      const outcome = await this.runCheck(snapshot2, PRECOMPUTE_TIMEOUT_MS);
      if (snapshot2.threadId) await this.postThreadLock(snapshot2.threadId, meetingId);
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
    async applyAgreedUpdate(index, snapshot2) {
      this.syncSnapshot(snapshot2);
      const entry = this.entry && this.entry.fingerprint === fingerprintOf(snapshot2) ? this.entry : null;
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
    sendAnyway(snapshot2) {
      this.syncSnapshot(snapshot2);
      this.overrideFor = fingerprintOf(snapshot2);
      this.persistClearance();
      const fingerprint = fingerprintOf(snapshot2);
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
    async checkSentNow(snapshot2) {
      this.syncSnapshot(snapshot2);
      return this.runCheck(snapshot2, PRECOMPUTE_TIMEOUT_MS, { final: true, mode: "sent" });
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
    async answerWhy(kind, snapshot2) {
      const prompt = this.whyPromptState;
      if (!prompt) return false;
      const snap = snapshot2 ?? this.whySnapshot ?? this.lastSnapshot;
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
    async decideSend(snapshot2) {
      const fingerprint = fingerprintOf(snapshot2);
      this.syncSnapshot(snapshot2);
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
        void this.echoFinal(snapshot2);
        const decision2 = decideFromResult(this.entry.result, dismissed, this.resolved, new Set(this.updated.keys()));
        if (decision2.allow && decision2.reason === "no-meeting") this.deps.recordNoMatchSend?.(decision2.noMatchReason);
        return decision2;
      }
      const outcome = await this.runCheck(snapshot2, SEND_BUDGET_MS, { final: true });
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
    async echoFinal(snapshot2) {
      try {
        await callBridge({
          fetchImpl: this.deps.fetchImpl,
          token: this.deps.token(),
          input: inputFor(snapshot2, this.chosenMeetingId ?? void 0, { final: true }),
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
    paneModel(snapshot2) {
      const fingerprint = fingerprintOf(snapshot2);
      this.syncSnapshot(snapshot2);
      const notes = [];
      if (snapshot2.hasAttachments) notes.push("Attachments are not checked.");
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
  var PRACTICE_SEEN_KEY = "proofaroPracticeSeen";
  function getPracticeSeen() {
    try {
      return Office.context.roamingSettings.get(PRACTICE_SEEN_KEY) === true;
    } catch {
      return true;
    }
  }
  function markPracticeSeen() {
    try {
      Office.context.roamingSettings.set(PRACTICE_SEEN_KEY, true);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function getPairedToken() {
    try {
      const v = Office.context.roamingSettings.get(TOKEN_KEY);
      return typeof v === "string" && v.trim() ? v.trim() : null;
    } catch {
      return null;
    }
  }
  function setPairedToken(token) {
    Office.context.roamingSettings.set(TOKEN_KEY, token.trim());
    Office.context.roamingSettings.saveAsync();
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
  function clearUncheckedSend() {
    try {
      Office.context.roamingSettings.set(UNCHECKED_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function getUncheckedSendAt() {
    try {
      const v = Office.context.roamingSettings.get(UNCHECKED_KEY);
      return typeof v === "number" && v > 0 ? v : null;
    } catch {
      return null;
    }
  }
  function clearNotConnectedSend() {
    try {
      Office.context.roamingSettings.set(NOT_CONNECTED_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function getNotConnectedSendAt() {
    try {
      const v = Office.context.roamingSettings.get(NOT_CONNECTED_KEY);
      return typeof v === "number" && v > 0 ? v : null;
    } catch {
      return null;
    }
  }
  function clearNoMatchSend() {
    try {
      Office.context.roamingSettings.set(NO_MATCH_KEY, 0);
      Office.context.roamingSettings.saveAsync();
    } catch {
    }
  }
  function getNoMatchSend() {
    try {
      const v = Office.context.roamingSettings.get(NO_MATCH_KEY);
      if (v && typeof v.at === "number" && v.at > 0) {
        return { reason: typeof v.reason === "string" ? v.reason : null, at: v.at };
      }
    } catch {
    }
    return null;
  }
  function showStatusInfoBar(line) {
    try {
      const messages = Office.context.mailbox.item.notificationMessages;
      if (!messages) return;
      if (!line) {
        if (typeof messages.removeAsync === "function") messages.removeAsync("proofaroCheckedStatus");
        return;
      }
      const add = () => {
        if (typeof messages.addAsync === "function") {
          messages.addAsync("proofaroCheckedStatus", {
            type: "informationalMessage",
            message: line,
            icon: "proofaro.icon.16",
            persistent: false
          });
        }
      };
      if (typeof messages.replaceAsync === "function") {
        messages.replaceAsync("proofaroCheckedStatus", {
          type: "informationalMessage",
          message: line,
          icon: "proofaro.icon.16",
          persistent: false
        }, (r) => {
          if (r.status !== Office.AsyncResultStatus.Succeeded) add();
        });
      } else add();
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
  function applyBody(newText) {
    return new Promise((resolve) => {
      try {
        Office.context.mailbox.item.body.setAsync(newText, { coercionType: Office.CoercionType.Text }, (r) => resolve(r.status === Office.AsyncResultStatus.Succeeded));
      } catch {
        resolve(false);
      }
    });
  }
  function sendItemNow() {
    const item = Office.context.mailbox.item;
    if (typeof item.sendAsync !== "function") return Promise.resolve(false);
    try {
      if (!Office.context.requirements.isSetSupported("Mailbox", "1.15")) return Promise.resolve(false);
    } catch {
    }
    return new Promise((resolve) => {
      try {
        item.sendAsync((r) => resolve(r.status === Office.AsyncResultStatus.Succeeded));
      } catch {
        resolve(false);
      }
    });
  }
  function onDraftChanged(handler) {
    const item = Office.context.mailbox.item;
    for (const eventType of [Office.EventType.RecipientsChanged, Office.EventType.SubjectChanged]) {
      try {
        item.addHandlerAsync(eventType, handler);
      } catch {
      }
    }
  }
  var browserFetch = (url, init) => fetch(url, init);
  var readItemView = () => Office.context.mailbox.item;
  function isReadModeItem() {
    try {
      return Array.isArray(readItemView().to);
    } catch {
      return false;
    }
  }
  function ownEmailAddress() {
    try {
      const email = Office.context.mailbox.userProfile?.emailAddress;
      return typeof email === "string" && email.trim() ? email.trim() : null;
    } catch {
      return null;
    }
  }
  function readSentMessageMeta() {
    try {
      const item = readItemView();
      const senderEmail = item.from?.emailAddress ?? item.sender?.emailAddress ?? null;
      const own = ownEmailAddress();
      const created = item.dateTimeCreated;
      const sentAtIso = created instanceof Date ? created.toISOString() : typeof created === "string" ? created : null;
      return {
        isOwn: !!senderEmail && !!own && senderEmail.trim().toLowerCase() === own.trim().toLowerCase(),
        senderEmail,
        sentAtIso
      };
    } catch {
      return { isOwn: false, senderEmail: null, sentAtIso: null };
    }
  }
  async function readSentSnapshot() {
    try {
      const item = readItemView();
      if (!item.body) return null;
      const bodyText = await getText((cb) => item.body.getAsync(Office.CoercionType.Text, cb));
      const recipients = (item.to ?? []).map(formatRecipient);
      const ccRecipients = (item.cc ?? []).map(formatRecipient);
      const own = ownEmailAddress();
      return {
        bodyText,
        recipients,
        ccRecipients,
        subject: typeof item.subject === "string" ? item.subject : "",
        hasAttachments: false,
        ...own ? { sender: own } : {}
      };
    } catch {
      return null;
    }
  }
  function draftCorrection(correction) {
    try {
      const item = readItemView();
      if (typeof item.displayReplyAllForm !== "function") return false;
      item.displayReplyAllForm(correction);
      return true;
    } catch {
      return false;
    }
  }

  // src/pane.ts
  var session = new SendCheckSession({
    token: getPairedToken,
    fetchImpl: browserFetch,
    clearance: getClearance,
    saveClearance,
    clearUncheckedSend,
    clearNotConnectedSend,
    clearNoMatchSend,
    // V4: a token won by one-click pairing persists through the paste path's own storage
    savePairedToken: setPairedToken,
    // W1: the practice catch's seen flag, in roaming settings like everything else here
    practiceSeen: getPracticeSeen,
    markPracticeSeen
  });
  var snapshot = null;
  var notice = "";
  var switcherForced = false;
  var sentMode = false;
  var practiceText = null;
  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== void 0) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  async function refresh(checkFirst) {
    snapshot = await readSnapshot();
    if (checkFirst) {
      if (sentMode) await session.checkSentNow(snapshot);
      else await session.checkNow(snapshot);
    }
    render(session.paneModel(snapshot));
  }
  function standingNoticeLine() {
    const candidates = [];
    const uncheckedAt = getUncheckedSendAt();
    if (uncheckedAt) candidates.push({ at: uncheckedAt, line: UNCHECKED_SEND_LINE });
    const notConnectedAt = getNotConnectedSendAt();
    if (notConnectedAt) candidates.push({ at: notConnectedAt, line: NOT_CONNECTED_SEND_LINE });
    const noMatch = getNoMatchSend();
    if (noMatch) {
      const reason = noMatch.reason === "no-recipients" || noMatch.reason === "no-meeting-in-window" || noMatch.reason === "only-weak" ? noMatch.reason : null;
      candidates.push({ at: noMatch.at, line: noMatchNoticeFor(reason) });
    }
    candidates.sort((a, b) => b.at - a.at);
    return candidates[0]?.line ?? null;
  }
  function render(model) {
    const root = document.getElementById("pane");
    if (!root || !snapshot) return;
    root.replaceChildren();
    root.append(el("h1", "Proofaro \u2014 check before you send", "title"));
    const standing = standingNoticeLine();
    if (standing) root.append(el("p", standing, "notice"));
    if (notice) {
      root.append(el("p", notice, "notice"));
      notice = "";
    }
    for (const note of model.notes) root.append(el("p", note, "note"));
    showStatusInfoBar(model.display === "detailed" ? model.statusLine : null);
    if (model.state === "needs-pairing" || model.state === "not-paired-token-rejected") {
      if (model.pairLine) root.append(el("p", model.pairLine, "notice"));
      const connect = el("button", "Connect to Proofaro");
      connect.addEventListener("click", () => {
        const asking = session.connect();
        if (snapshot) render(session.paneModel(snapshot));
        void asking.then((outcome) => {
          if (!snapshot) return;
          if (outcome.kind === "granted") {
            notice = PAIR_GRANTED_LINE;
            void refresh(true);
          } else {
            render(session.paneModel(snapshot));
          }
        });
      });
      root.append(connect);
      root.append(el("p", "Pair this add-in with Proofaro on this computer. In the Proofaro app, open Settings \u2192 Send-Time Check, turn the check on, and paste the token it shows here. The check then runs entirely on this computer \u2014 your drafts are never sent anywhere else."));
      const input = el("input");
      input.type = "text";
      input.placeholder = "Paste the token from Proofaro Settings";
      input.autocomplete = "off";
      const save = el("button", "Pair");
      save.addEventListener("click", () => {
        if (!input.value.trim()) {
          notice = "Paste the token first.";
          render(model);
          return;
        }
        setPairedToken(input.value);
        notice = "Paired. Checking this draft now\u2026";
        void refresh(true);
      });
      root.append(input, save);
      return;
    }
    if (model.state === "bridge-down") {
      const retry = el("button", "Check again");
      retry.addEventListener("click", () => {
        void refresh(true);
      });
      root.append(el("p", "Open the Proofaro app (and check its Settings \u2192 Send-Time Check switch) \u2014 then try again. Until then, this draft sends unchecked, as it should: Proofaro never blocks your mail."), retry);
      return;
    }
    if (model.state === "unknown") {
      const go = el("button", "Check this draft");
      go.addEventListener("click", () => {
        void refresh(true);
      });
      root.append(go);
      return;
    }
    const renderSwitcher = () => {
      if (model.candidates.length < 1) return;
      if (model.state !== "no-meeting" && model.candidates.length < 2 && !model.openSwitcher && !switcherForced) return;
      const select = el("select");
      for (const c of model.candidates) {
        const basis = c.strength === "weak" ? "first name only" : c.reason ?? "";
        const option = el("option", `${c.title} \xB7 ${shortDate(c.date)}${basis ? ` \u2014 ${basis}` : ""}`);
        option.value = c.id;
        option.selected = c.selected;
        select.append(option);
      }
      select.addEventListener("change", () => {
        if (!snapshot) return;
        void session.switchMeeting(select.value, snapshot).then(() => {
          if (snapshot) render(session.paneModel(snapshot));
        });
      });
      const label = el("label", "Check against a different meeting: ");
      label.append(select);
      root.append(label);
    };
    const renderPractice = () => {
      const practice = model.practice;
      if (!practice) return;
      if (!practice.visible) {
        const entryBtn = el("button", PRACTICE_ENTRY);
        entryBtn.addEventListener("click", () => {
          session.openPractice();
          if (snapshot) render(session.paneModel(snapshot));
        });
        root.append(entryBtn);
        return;
      }
      const box = el("section", void 0, "card practice");
      box.append(el("h2", PRACTICE_TITLE));
      box.append(el("p", PRACTICE_BODY));
      const area = el("textarea");
      area.value = practiceText ?? practice.draftText;
      area.rows = 6;
      area.addEventListener("input", () => {
        practiceText = area.value;
      });
      box.append(area);
      const trySend = el("button", PRACTICE_BUTTON);
      trySend.addEventListener("click", () => {
        practiceText = area.value;
        void session.checkPractice(area.value).then(() => {
          if (snapshot) render(session.paneModel(snapshot));
        });
      });
      box.append(trySend);
      if (practice.statusLine) box.append(el("p", practice.statusLine, "clean"));
      for (const card of practice.cards) {
        box.append(el("p", `You wrote: ${card.draftText ?? ""}`));
        box.append(el("p", cardSourceLine(card)));
      }
      if (practice.resultLine) box.append(el("p", practice.resultLine, "clean"));
      root.append(box);
    };
    const renderWhy = () => {
      if (!model.whyPrompt) return;
      const box = el("section", void 0, "card why");
      box.append(el("h2", WHY_QUESTION));
      const answer = (kind, label) => {
        const b = el("button", label);
        b.addEventListener("click", () => {
          if (!snapshot) return;
          void session.answerWhy(kind, snapshot).then(() => {
            if (snapshot) render(session.paneModel(snapshot));
          });
        });
        return b;
      };
      box.append(
        answer("changed", WHY_BUTTONS.changed),
        answer("wrong-meeting", WHY_BUTTONS.wrongMeeting),
        answer("not-a-mismatch", WHY_BUTTONS.notAMismatch)
      );
      const dismissWhy = el("button", "Dismiss");
      dismissWhy.addEventListener("click", () => {
        session.dismissWhy();
        if (snapshot) render(session.paneModel(snapshot));
      });
      box.append(dismissWhy);
      root.append(box);
    };
    const renderPromise = () => {
      if (!model.promiseSuggestion) return;
      const box = el("section", void 0, "card promise");
      box.append(el("h2", model.promiseSuggestion.question));
      const answer = (yes, label) => {
        const b = el("button", label);
        b.addEventListener("click", () => {
          void session.answerPromise(yes).then(() => {
            if (snapshot) render(session.paneModel(snapshot));
          });
        });
        return b;
      };
      box.append(answer(true, "\u2713 Yes"), answer(false, "No"));
      const dismissPromise = el("button", "Dismiss");
      dismissPromise.addEventListener("click", () => {
        session.dismissPromise();
        if (snapshot) render(session.paneModel(snapshot));
      });
      box.append(dismissPromise);
      root.append(box);
    };
    if (model.state === "no-meeting") {
      renderSwitcher();
      renderPractice();
      renderWhy();
      renderPromise();
      return;
    }
    const lockedLine = threadLockedLine({ matchedMeeting: model.meeting, mismatches: [], candidates: [], thread: model.threadLocked ? { state: "locked", meetingId: "" } : void 0 });
    if (model.threadLocked && lockedLine) {
      root.append(el("p", lockedLine, "meeting"));
      const change = el("button", THREAD_ASK_CHANGE);
      change.addEventListener("click", () => {
        switcherForced = true;
        if (snapshot) render(session.paneModel(snapshot));
      });
      root.append(change);
    } else if (model.header) root.append(el("p", model.header, "meeting"));
    if (model.alsoPossible) root.append(el("p", model.alsoPossible, "meeting"));
    if (model.statusLine) root.append(el("p", model.statusLine, "clean"));
    if (model.recordLine) root.append(el("p", model.recordLine, "note"));
    if (model.threadAsk) {
      const ask = model.threadAsk;
      root.append(el("p", threadAskLine(ask.title, ask.date), "meeting"));
      const yes = el("button", THREAD_ASK_YES);
      yes.addEventListener("click", () => {
        void session.acceptThread().then(() => {
          if (snapshot) render(session.paneModel(snapshot));
        });
      });
      const change = el("button", THREAD_ASK_CHANGE);
      change.addEventListener("click", () => {
        switcherForced = true;
        if (snapshot) render(session.paneModel(snapshot));
      });
      root.append(yes, change);
    }
    renderSwitcher();
    if (model.state === "clean" && !model.statusLine) {
      root.append(el("p", model.cards.length ? "Every card below is settled \u2014 nothing stands against this draft." : "No mismatches found. Still worth one last read.", "clean"));
    }
    for (const card of model.cards) {
      const box = el("section", void 0, `card ${card.state}`);
      const heading = cardHeadingFor(card);
      box.append(el("h2", card.confidence === "low" ? `${heading} \u2014 worth a look` : heading));
      const itemLine = itemLineFor(card);
      if (itemLine) box.append(el("p", itemLine, "item"));
      if (card.draftText) box.append(el("p", `You wrote: ${card.draftText}`));
      box.append(el("p", cardSourceLine(card)));
      const also = alsoSaidLine(card);
      if (also) box.append(el("p", also, "note"));
      if (card.confidence === "low" && card.lowReason) box.append(el("p", card.lowReason, "note"));
      if (card.state === "open") {
        if (card.canFix && card.fix) {
          const fix = el("button", "Fix it");
          fix.addEventListener("click", () => {
            if (!snapshot) return;
            const fixed = applyFixToBody(snapshot.bodyText, {
              type: card.type,
              draftText: card.draftText,
              meetingText: card.meetingText,
              timestamp: card.timestamp,
              fix: card.fix
            });
            if (!fixed) {
              notice = "That line has changed since the check \u2014 check again and fix it by hand.";
              void refresh(true);
              return;
            }
            void applyBody(fixed).then((ok) => {
              session.markResolved(card.index);
              notice = ok ? "Fixed in your draft. Checking again\u2026" : "Outlook would not apply the fix \u2014 change that line by hand.";
              void refresh(true);
            });
          });
          box.append(fix);
        }
        if (card.updateable) {
          const changed = el("button", "Changed after the call");
          changed.addEventListener("click", () => {
            if (!snapshot) return;
            void session.applyAgreedUpdate(card.index, snapshot).then((ok) => {
              notice = ok ? "" : "Proofaro could not save that update \u2014 the card stays as it is.";
              if (snapshot) render(session.paneModel(snapshot));
            });
          });
          box.append(changed);
        }
        const dismiss = el("button", "Not a mismatch");
        dismiss.addEventListener("click", () => {
          session.dismiss(card.index);
          if (snapshot) render(session.paneModel(snapshot));
        });
        box.append(dismiss);
        if (card.flagged) {
          box.append(el("p", FLAG_WRONG_THANKS, "settled"));
        } else {
          const flag = el("button", FLAG_WRONG_BUTTON);
          flag.addEventListener("click", () => {
            void session.flagWrong(card.index).then((ok) => {
              if (!ok) notice = "Proofaro could not note that \u2014 the card stays as it is.";
              if (snapshot) render(session.paneModel(snapshot));
            });
          });
          box.append(flag);
        }
        if (card.correction) {
          const correction = card.correction;
          const draftBtn = el("button", DRAFT_CORRECTION_BUTTON);
          draftBtn.addEventListener("click", () => {
            if (!draftCorrection(correction)) notice = "Outlook could not open the correction draft \u2014 copy the correction from the card by hand.";
            if (snapshot) render(session.paneModel(snapshot));
          });
          box.append(draftBtn);
        }
      } else if (card.state === "updated" && card.update) {
        box.append(el("p", `Updated: ${card.update.oldValue} \u2192 ${card.update.newValue}. Future emails will use ${card.update.newValue}.`, "settled"));
        const undo = el("button", "Undo");
        undo.addEventListener("click", () => {
          void session.undoAgreedUpdate(card.index).then((ok) => {
            notice = ok ? "" : "Proofaro could not undo that update.";
            if (snapshot) render(session.paneModel(snapshot));
          });
        });
        box.append(undo);
      } else {
        box.append(el("p", card.state === "resolved" ? "Fixed." : "Dismissed \u2014 it will not hold your send.", "settled"));
      }
      root.append(box);
    }
    if (model.lowHidden > 0) {
      const link = el("button", lowLinkText(model.lowHidden));
      link.addEventListener("click", () => {
        session.revealLow();
        if (snapshot) render(session.paneModel(snapshot));
      });
      root.append(link);
    }
    renderWhy();
    renderPromise();
    renderPractice();
    if (model.activeCount > 0 && !sentMode) {
      const anyway = el("button", "Send anyway", "send-anyway");
      anyway.addEventListener("click", () => {
        if (!snapshot) return;
        session.sendAnyway(snapshot);
        void sendItemNow().then((sent) => {
          if (!sent && snapshot) {
            notice = "Your choices are saved \u2014 press Send in Outlook and this draft will go as it is.";
            render(session.paneModel(snapshot));
          }
        });
      });
      root.append(anyway);
    }
    const again = el("button", "Check again");
    again.addEventListener("click", () => {
      void refresh(true);
    });
    root.append(again);
  }
  function initSentPane() {
    const root = document.getElementById("pane");
    if (!root) return;
    const meta = readSentMessageMeta();
    root.replaceChildren();
    root.append(el("h1", "Proofaro \u2014 check before you send", "title"));
    if (!meta.isOwn) {
      root.append(el("p", "Open one of your own sent emails to check it against its meeting."));
      return;
    }
    const check = el("button", CHECK_SENT_BUTTON);
    check.addEventListener("click", () => {
      if (meta.sentAtIso && sentCheckAge(meta.sentAtIso, Date.now()) === "too-old") {
        root.replaceChildren();
        root.append(el("h1", "Proofaro \u2014 check before you send", "title"));
        root.append(el("p", SENT_TOO_OLD_LINE, "notice"));
        root.append(check);
        return;
      }
      void readSentSnapshot().then(async (snap) => {
        if (!snap) return;
        sentMode = true;
        snapshot = snap;
        await session.checkSentNow(snap);
        render(session.paneModel(snap));
      });
    });
    root.append(check);
  }
  Office.onReady(() => {
    if (isReadModeItem()) {
      initSentPane();
      return;
    }
    void refresh(true);
    onDraftChanged(() => {
      void readSnapshot().then((s) => {
        snapshot = s;
        session.schedulePrecompute(s);
        setTimeout(() => {
          if (snapshot) render(session.paneModel(snapshot));
        }, 1200);
      }).catch(() => {
      });
    });
  });
})();
