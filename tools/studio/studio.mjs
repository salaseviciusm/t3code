/**
 * Renders a Studio snapshot as one standalone HTML page. Pure: no I/O, clock, network or imports.
 * Every snapshot field is untrusted. Text goes through `text()` and `esc()`, links through `link()`.
 */

const STATUSES = {
  working: "Working",
  idle: "Idle",
  waiting: "Waiting",
  stopped: "Stopped",
  unknown: "Status unknown",
};
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const ACCENTS = ["#2f7d6b", "#5b63c7", "#b0476f", "#2b78a8", "#7d6a1e", "#8a4fb0"];
const SHAPES = ["circle", "arch", "leaf", "block", "drop"];
const MAX_NOTCHES = 20;
/** WT's own limit for a next step, so a hold at the end of one is never cut off. */
const MAX_NEXT = 220;

const INVISIBLE = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;
const REDACTIONS = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/giu, "[link]"],
  [
    /(^|[^\w./-])(?:~\/\S*|\/(?:Users|home|root|Volumes|private|tmp|var|opt|etc|mnt|srv|usr|Applications|Library)\b\S*)/gu,
    "$1[path]",
  ],
  [/(?:\b[a-z]:\\|\\\\)\S+/giu, "[path]"],
  [/\bbearer\s+\S+/giu, "[hidden]"],
  [/\b[\w-]*(?:token|secret|password|passwd|api[_-]?key)\s*[=:]\s*\S+/giu, "[hidden]"],
];
const KNOWN_SECRET =
  /\b(?:(?:sk|pk|rk)[-_][\w-]{12,}|gh[a-z]_\w{16,}|github_pat_\w+|glpat-[\w-]{10,}|xox[a-z]-[\w-]{10,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|eyJ[\w-]{8,}\.[\w.-]+)/giu;
const OPAQUE = /\b(?=\w*\d)(?=\w*[a-z])\w{32,}/giu;
const SECRET_PARAM =
  /(?:^|[?&#;/])(?:[\w.-]*(?:token|secret|passw|credential|signature|session|auth|api[_-]?key|jwt)[\w.-]*|key|code|sig|pin|otp|ticket|pair)=/iu;
const AUTH_ROUTE = /\/(?:pair|oauth|auth|login)(?:[/?#]|$)/iu;
const LOCAL_PATH =
  /(?:^|[/=#])(?:Users|Volumes|private)\/|[=#]~?\/(?:home|root|tmp|var|etc)\/|\bfile:\//u;
/** Credentials inside a nested address, such as a draft link's `repo`. `ssh://git@host` is fine. */
const NESTED_LOGIN = /https?:\/\/[^/?#\s]*@|:\/\/[^/?#\s@]*:[^/?#\s]*@/iu;

const record = (value) => (typeof value === "object" && value !== null ? value : {});
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const matches = (pattern, value) => value.search(pattern) !== -1;

const esc = (value) =>
  String(value).replace(
    /[&<>"']/gu,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );

/** Cleaned, redacted and shortened plain text, or "" when absent. Callers still escape it. */
function text(value, limit) {
  if (typeof value !== "string") return "";
  let clean = value
    .toWellFormed()
    .replace(INVISIBLE, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  // A label can be longer than what it hides, and must not push a fitting sentence over the limit.
  const fits = [...clean].length <= limit;
  for (const [pattern, label] of REDACTIONS) clean = clean.replace(pattern, label);
  clean = clean.replace(KNOWN_SECRET, "[hidden]").replace(OPAQUE, "[hidden]");
  const chars = [...clean];
  return !fits && chars.length > limit
    ? `${chars
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`
    : clean;
}

function httpsUrl(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" ? url : null;
}

function decoded(value) {
  try {
    return decodeURIComponent(decodeURIComponent(value));
  } catch {
    return null;
  }
}

/** `href` is set only for a link that is safe to show. `blocked` tells a refusal from an absence. */
function link(value, origins) {
  if (value === undefined || value === null || value === "") return { href: null, blocked: false };
  const refused = { href: null, blocked: true };
  const url = httpsUrl(value);
  if (!url || !origins.has(url.origin) || url.username || url.password) return refused;
  const route = decoded(url.pathname + url.search + url.hash);
  if (route === null) return refused;
  // A path may hold a content hash, so a long opaque value is refused only after `?` or `#`.
  const unsafe =
    [SECRET_PARAM, KNOWN_SECRET, AUTH_ROUTE, LOCAL_PATH, NESTED_LOGIN].some((p) =>
      matches(p, route),
    ) || matches(OPAQUE, route.replace(/^[^?#]*/u, ""));
  return unsafe ? refused : { href: url.href, blocked: false };
}

/** T3's `/new` page only prepares an unsent message. It never resumes a session. */
const isDraft = ({ href }) => href !== null && /^\/new\/?$/iu.test(decoded(new URL(href).pathname));

/** Steer promises the session that already exists, so a link that would start another is refused. */
function steerLink(value, origins) {
  const steer = link(value, origins);
  return isDraft(steer) ? { href: null, blocked: true } : steer;
}

/** First path parts T3 serves as something else, as in `packages/shared/src/threadLinks.ts`. */
const NOT_THREADS = new Set(
  "api assets attachments draft mcp oauth projects settings threads".split(" "),
);

/** The one conversation a checked link opens, or null. Its query is dropped: it can fill the composer. */
function thread({ href }, t3Origin) {
  const url = href === null ? null : new URL(href);
  if (!url || url.origin !== t3Origin) return null;
  const parts = url.pathname.match(/^\/(?:threads\/)?([^/]+)\/([^/]+)\/?$/u);
  if (!parts) return null;
  const [environment, id] = parts.slice(1).map(decodeURIComponent);
  if (NOT_THREADS.has(environment.toLowerCase())) return null;
  return { key: JSON.stringify([environment, id]), href: url.origin + url.pathname };
}

const luminance = (rgb) =>
  rgb
    .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Moves a colour toward black or white until text in it reads on the paper behind it. */
function readable(hex, paper, toward) {
  const channels = (color) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  const base = channels(hex);
  const back = luminance(channels(paper));
  for (let step = 0; ; step += 1) {
    const mixed = base.map((v) => Math.round(v + ((toward - v) * step) / 20));
    const [low, high] = [luminance(mixed), back].sort((a, b) => a - b);
    if ((high + 0.05) / (low + 0.05) >= 5 || step === 20) return `rgb(${mixed.join(" ")})`;
  }
}

/** Follows the project, not its position, so a lead keeps its look when the order changes. */
function identity(seed, used, size) {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.codePointAt(0), 16777619) >>> 0;
  let pick = hash % size;
  for (let tries = 0; used.has(pick) && tries < size; tries += 1) pick = (pick + 1) % size;
  used.add(pick);
  return pick;
}

function initials(name) {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0 || name.startsWith("[")) return "?";
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]) : [...words[0]];
  return letters.slice(0, 2).join("");
}

function readProjects(snapshot, origins) {
  const usedAccents = new Set();
  const usedShapes = new Set();
  const list = Array.isArray(snapshot.projects) ? snapshot.projects : [];
  const t3Origin = httpsUrl(snapshot.t3Url)?.origin;
  return list.map((value) => {
    const raw = record(value);
    const name = text(raw.name, 60);
    const seed = typeof raw.id === "string" && raw.id ? raw.id : name;
    const suggested = ACCENTS[identity(seed, usedAccents, ACCENTS.length)];
    const given = typeof raw.accent === "string" && /^#[0-9a-f]{6}$/iu.test(raw.accent);
    const t3 = link(raw.projectUrl, origins);
    const steer = steerLink(raw.steerUrl, origins);
    return {
      name: name || "Unnamed project",
      initials: initials(name),
      accent: given ? raw.accent : suggested,
      shape: SHAPES[identity(seed, usedShapes, SHAPES.length)],
      fromWt: raw.statusSource === "WT",
      status: Object.hasOwn(STATUSES, raw.status) ? raw.status : "unknown",
      headline: text(raw.headline, 180),
      next: text(raw.next, MAX_NEXT),
      done: count(raw.done),
      total: count(raw.total),
      needsYou: count(raw.needsYou),
      release: raw.release === true,
      board: link(raw.boardUrl, origins),
      t3,
      steer,
      lead: thread(t3, t3Origin) ?? thread(steer, t3Origin),
      review: link(raw.reviewUrl, origins),
    };
  });
}

function progress({ done, total }) {
  const note = (words) => `<p class="progress quiet">${words}</p>`;
  if (total === null) {
    return note(done ? `${done} done, roadmap size not reported` : "Roadmap not reported");
  }
  if (total === 0) return note("No roadmap items yet");
  if (done === null) return note(`${plural(total, "roadmap item")}, progress not reported`);
  if (done > total) return note(`Roadmap counts disagree: ${done} done of ${total}`);
  const track =
    total <= MAX_NOTCHES
      ? Array.from({ length: total }, (_, i) => `<i${i < done ? ' class="on"' : ""}></i>`).join("")
      : `<b style="width:${Math.floor((done / total) * 1000) / 10}%"></b>`;
  return `<div class="progress"><span class="track" aria-hidden="true">${track}</span><span class="tally"><strong>${done}</strong> of ${total}<span class="sr"> roadmap items done</span></span></div>`;
}

function waiting(project) {
  const { needsYou, review, board, name } = project;
  if (!needsYou) return "";
  const href = review.href ?? board.href;
  const what = plural(needsYou, "item");
  if (!href) return `<p class="decide">${what} for you</p>`;
  const label = review.href ? `Review ${what}` : `See ${what} on the board`;
  return `<a class="decide" href="${esc(href)}" aria-label="${esc(`${label}: ${name}`)}">${label}</a>`;
}

function actions(project) {
  const { steer, t3, board, review, needsYou, name } = project;
  const draft = isDraft(t3);
  const items = waiting(project);
  // The first link is the main one, so a new draft comes after the session and board that exist.
  const buttons = [
    ["Steer", steer.href],
    ["Open in T3", draft ? null : t3.href],
    // Without a review page, the items button already opens the board.
    ["Board", needsYou && !review.href ? null : board.href],
    ["Draft in T3", draft ? t3.href : null],
    ["Review", needsYou ? null : review.href],
  ]
    .filter(([, href]) => href)
    .map(
      ([label, href], index) =>
        `<a class="button${index === 0 ? " main" : ""}" href="${esc(href)}" aria-label="${esc(`${label}: ${name}`)}">${label}</a>`,
    );
  const problems = [
    steer.blocked && "Steer link blocked",
    t3.blocked && "T3 link blocked",
    board.blocked ? "Board link blocked" : !board.href && "No board link",
    review.blocked && "Review link blocked",
  ].filter(Boolean);
  return (
    (needsYou === null ? `<p class="quiet">Items for you not reported</p>` : "") +
    (items || buttons.length ? `<div class="actions">${items}${buttons.join("")}</div>` : "") +
    (problems.length ? `<p class="quiet">${problems.join(" · ")}</p>` : "")
  );
}

const tone = ({ accent }) =>
  `--tone:light-dark(${readable(accent, "#ffffff", 0)},${readable(accent, "#19211d", 255)})`;

/** One tap to each lead's conversation. A thread shared by two projects is listed once. */
function jump(projects) {
  const seen = new Set();
  const leads = projects.filter(({ lead }) => lead && !seen.has(lead.key) && seen.add(lead.key));
  if (leads.length === 0) return "";
  const some =
    leads.length < projects.length ? ` <span>${leads.length} of ${projects.length}</span>` : "";
  return `<nav class="jump" aria-labelledby="jump"><p id="jump">Open a lead in T3${some}</p>
<div>${leads
    .map(
      (project) =>
        `<a href="${esc(project.lead.href)}" style="${tone(project)}">${esc(project.name)}</a>`,
    )
    .join("")}</div></nav>`;
}

function card(project, index) {
  const { name, status } = project;
  // WT reports its own workstation, which says nothing about the T3 conversation.
  const state = project.fromWt ? `WT activity: ${status}` : STATUSES[status];
  return `<article class="lead${index === 0 ? " focus" : ""}" data-needs="${project.needsYou > 0 ? "yes" : "no"}" style="${tone(project)}" aria-labelledby="lead-${index}">
<header><span class="tile ${project.shape}" aria-hidden="true">${esc(project.initials)}</span>
<div><h2 id="lead-${index}">${esc(name)}</h2><p class="state"><span class="dot ${status}" aria-hidden="true"></span>${state}${project.release ? '<span class="tag">Release</span>' : ""}</p></div></header>
<p class="headline${project.headline ? "" : " quiet"}">${esc(project.headline || "No headline reported")}</p>
${progress(project)}
<p class="next${project.next ? "" : " quiet"}"><span>Next</span>${esc(project.next || "Not reported")}</p>
${actions(project)}
</article>`;
}

function timestamp(value) {
  const iso =
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/u.test(value);
  const at = iso ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return "time unknown";
  const two = (n) => String(n).padStart(2, "0");
  const label = `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}, ${two(at.getUTCHours())}:${two(at.getUTCMinutes())} UTC`;
  return `<time datetime="${at.toISOString()}">${label}</time><span id="age"></span>`;
}

/** Only a page its service renders per request may offer a reload. An export stays a snapshot. */
function freshness(snapshot, origins) {
  const when = timestamp(snapshot.updatedAt);
  if (snapshot.freshOnLoad !== true) {
    return `<p class="saved"><strong>Snapshot, not live</strong><span>Saved ${when}</span></p>`;
  }
  const { href, blocked } = link(snapshot.refreshUrl, origins);
  // Following a link to the open page with a fragment would only scroll.
  const reload = href
    ? `<a href="${esc(href.replace(/#.*$/u, ""))}">Reload to refresh</a>`
    : `<span>Reload to refresh${blocked ? " (link blocked)" : ""}</span>`;
  return `<p class="saved fresh"><span>Updated ${when}</span><span class="reload"><span aria-hidden="true">·</span>${reload}</span></p>`;
}

function summary(projects) {
  if (projects.length === 0) return ["No projects here", "This snapshot lists no projects."];
  const asking = projects.filter((project) => project.needsYou > 0);
  const silent = projects.filter((project) => project.needsYou === null).length;
  const total = asking.reduce((sum, project) => sum + project.needsYou, 0);
  const missing = silent ? ` ${silent} did not report.` : "";
  if (total === 0) {
    return silent
      ? ["No items for you reported", `${plural(projects.length, "project")}.${missing}`]
      : ["Nothing needs you", `${plural(projects.length, "project")}, no open items for you.`];
  }
  return [
    `${plural(total, "item")} ${total === 1 ? "needs" : "need"} you`,
    `In ${asking.length} of ${plural(projects.length, "project")}.${missing}`,
  ];
}

function dock(snapshot, origins) {
  const origin = httpsUrl(snapshot.origin);
  // The host root is a guess for when no index was named, never a stand-in for a bad one.
  const boards =
    snapshot.boardsUrl === undefined ? origin && `${origin.origin}/` : snapshot.boardsUrl;
  const items = [
    ["Open T3", link(snapshot.t3Url, origins)],
    ["Boards", link(boards, origins)],
    ["Machine", link(snapshot.machineUrl, origins)],
  ];
  return `<nav class="dock" aria-label="Shortcuts">${items
    .map(([label, { href, blocked }]) =>
      href
        ? `<a href="${esc(href)}">${label}</a>`
        : `<span>${label}<small>${blocked ? "link blocked" : "no link"}</small></span>`,
    )
    .join("")}</nav>`;
}

/** Optional ways into T3's own screens. It holds links only, never issue data. */
function screens(snapshot, origins) {
  const items = [
    ["Projects", link(snapshot.projectsUrl, origins)],
    ["Issues", link(snapshot.issuesUrl, origins)],
    ["Linear", link(snapshot.linearUrl, origins)],
  ].filter(([, { href, blocked }]) => href || blocked);
  if (items.length === 0) return "";
  return `<nav class="screens" aria-label="T3 screens"><p>T3 opens workspaces. Linear tracks issues, if connected.</p>
<div>${items
    .map(([label, { href }]) =>
      href ? `<a href="${esc(href)}">${label}</a>` : `<span>${label} link blocked</span>`,
    )
    .join("")}</div></nav>`;
}

/** Shows the saved time in the phone's own zone and how old it is. Its hash is in the page's CSP. */
export const AGE_SCRIPT = `(()=>{const t=document.querySelector("time"),a=document.getElementById("age");if(!t||!a)return;const at=Date.parse(t.dateTime);t.textContent=new Date(at).toLocaleString([],{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});const show=()=>{const m=Math.floor((Date.now()-at)/6e4),h=Math.floor(m/60),d=Math.floor(h/24);a.textContent=" · "+(m<-1?"clock mismatch":m<1?"just now":m<60?m+" min ago":h<48?h+" h ago":d+" days ago")};show();setInterval(show,6e4);document.addEventListener("visibilitychange",show);addEventListener("pageshow",show)})()`;
export const AGE_SCRIPT_HASH = "sha256-H310CBSK4+vRQ0+BsQAOmM/cpNEFSi53zqq5BA48CBU=";

const STYLE = `
:where(:root){color-scheme:light dark}
:root{--paper:var(--background,light-dark(#eef2ef,#0f1512));--panel:var(--card,light-dark(#fff,#19211d));--ink:var(--foreground,light-dark(#16211c,#e6ede9));--soft:var(--muted-foreground,light-dark(#53615a,#9daca4));--line:var(--border,light-dark(#d3dbd6,#2d3833));--you:light-dark(#ffc454,#f2b544);--on-you:#2b1c00;--round:ui-rounded,"SF Pro Rounded",system-ui,sans-serif}
*{box-sizing:border-box}
:where(html){background:var(--paper);color:var(--ink);font:16px/1.45 system-ui,sans-serif;-webkit-text-size-adjust:100%;padding:max(20px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) 0 max(16px,env(safe-area-inset-left))}
body{margin:0 auto;max-width:760px;overflow-wrap:anywhere}
p,h1,h2,fieldset{margin:0;padding:0;border:0}
a{color:inherit;text-decoration:none;-webkit-tap-highlight-color:transparent}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.quiet{color:var(--soft)}
h1{font:600 15px/1.2 var(--round);color:var(--soft)}
.lede{font:700 30px/1.08 var(--round);letter-spacing:-.02em;margin-top:4px;text-wrap:balance}
.sub{color:var(--soft);margin-top:4px}
.saved{display:flex;flex-wrap:wrap;gap:0 10px;margin-top:12px;padding:8px 0;border-block:1px dashed var(--line);font-size:14px;color:var(--soft)}
.saved strong{color:var(--ink);font-weight:600}
.fresh{flex-wrap:nowrap;align-items:center;justify-content:space-between;padding:2px 0}
.fresh>span{text-wrap:balance}
.reload{display:flex;align-items:center;gap:8px;min-height:44px}
.reload a{white-space:nowrap}
.reload a,.screens a{display:inline-flex;align-items:center;min-height:44px;color:var(--ink);font-weight:600;text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--ink) 35%,transparent);text-underline-offset:4px}
.screens{margin-top:20px;font-size:14px;color:var(--soft)}
.screens p{font-size:13px;text-wrap:balance}
.screens div{display:flex;flex-wrap:wrap;align-items:center;gap:0 24px}
.screens a{min-width:44px;font:600 16px/1.2 var(--round)}
.jump{margin-top:12px}
.jump p{font-size:14px;color:var(--soft)}
.jump span{margin-left:6px}
.jump div{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.jump a{flex:1 0 auto;min-width:25%;max-width:100%;padding:0 10px;border-radius:13px;font:600 15px/46px var(--round);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:color-mix(in srgb,var(--tone) 16%,var(--panel));box-shadow:inset 0 -3px 0 var(--tone);transition:transform .12s,filter .12s}
.top{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:8px 16px}
.filter{display:grid;grid-template-columns:auto auto;padding:4px;border-radius:18px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.filter label{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border-radius:14px;white-space:nowrap;font:600 16px/1 var(--round);color:var(--soft);cursor:pointer}
.filter input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.filter label:has(:checked){background:light-dark(var(--panel),color-mix(in srgb,var(--ink) 20%,var(--panel)));color:var(--ink);box-shadow:0 1px 2px rgb(0 0 0/.16)}
.filter label:has(:focus-visible){outline:3px solid var(--ink);outline-offset:2px}
.leads{display:grid;gap:12px;margin-top:12px}
.lead{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:24px;background:var(--panel);border:1px solid var(--line);min-width:0}
.lead>header{display:flex;align-items:center;gap:12px}
.lead>header>div{min-width:0}
h2{font:700 20px/1.15 var(--round);letter-spacing:-.01em}
.state{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-top:4px;font-size:14px;color:var(--soft)}
.tag{padding:1px 8px;border:1px solid var(--tone);border-radius:99px;color:var(--tone);font-size:13px}
.tile{flex:none;display:grid;place-items:center;width:46px;height:46px;background:var(--tone);color:light-dark(#fff,#101613);font:700 18px/1 var(--round);border-radius:50%}
.tile.arch{border-radius:50% 50% 22% 22%}.tile.leaf{border-radius:50% 16%}.tile.block{border-radius:26%}.tile.drop{border-radius:50% 50% 50% 12%}
.dot{flex:none;width:11px;height:11px;border-radius:50%;border:2px solid var(--soft)}
.dot.working{background:var(--tone);border-color:var(--tone)}
.dot.waiting{background:linear-gradient(90deg,var(--soft) 50%,transparent 50%)}
.dot.stopped{border-radius:2px;background:var(--soft)}
.dot.unknown{border-style:dotted}
.progress{display:flex;align-items:center;gap:12px;font-size:14px}
.track{flex:1;display:flex;gap:3px;height:10px;min-width:0}
.track i{flex:1;border-radius:3px;background:color-mix(in srgb,var(--tone) 20%,transparent)}
.track i.on{background:var(--tone)}
.track:has(b){border-radius:5px;overflow:hidden;background:color-mix(in srgb,var(--tone) 20%,transparent)}
.track b{background:var(--tone)}
.tally{flex:none;color:var(--soft);font-variant-numeric:tabular-nums}
.tally strong{color:var(--ink)}
.next{font-size:15px}
.next span{margin-right:8px;font-weight:600;color:var(--tone)}
.actions{display:flex;flex-wrap:wrap;gap:8px}
.button,a.decide{display:flex;align-items:center;justify-content:center;min-height:48px;padding:8px 14px;border-radius:15px;font:600 16px/1.2 var(--round);text-align:center;box-shadow:inset 0 -2px 0 rgb(0 0 0/.14);transition:transform .12s,filter .12s}
.button{flex:1 0 auto;white-space:nowrap;background:color-mix(in srgb,var(--ink) 9%,transparent)}
.button.main{flex-grow:3}
a.decide{flex:3 0 auto}
.actions:has(>:nth-child(4)) .button{flex:1 0 40%}
.focus .button.main{background:var(--ink);color:var(--paper)}
.decide{background:var(--you);color:var(--on-you)}
p.decide{flex:1 0 100%;padding:12px 14px;border-radius:15px;font:600 16px/1.2 var(--round)}
.focus{padding:18px;border-radius:28px;background:color-mix(in srgb,var(--tone) 11%,var(--panel));border-color:color-mix(in srgb,var(--tone) 30%,var(--line))}
.focus .tile{width:52px;height:52px;font-size:20px}
.focus h2{font-size:25px}
.focus .headline{font-size:18px;line-height:1.35}
.focus .track{height:14px}.focus .track i{border-radius:4px}.focus .track:has(b){border-radius:7px}
.none{display:none;padding:28px 16px;border:1px dashed var(--line);border-radius:24px;text-align:center;color:var(--soft)}
body:has(#show-needs:checked) .lead[data-needs=no]{display:none}
body:has(#show-needs:checked):not(:has([data-needs=yes])) .none{display:block}
.dock{position:sticky;bottom:0;z-index:1;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:16px;padding:10px 0 max(14px,env(safe-area-inset-bottom));background:var(--paper);border-top:1px solid var(--line)}
.dock>*{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:50px;border-radius:15px;font:600 16px/1.2 var(--round);transition:transform .12s,filter .12s}
.dock a{background:var(--panel);border:1px solid var(--line);box-shadow:inset 0 -2px 0 rgb(0 0 0/.1)}
.dock span{color:var(--soft);border:1px dashed var(--line)}
.dock small{font:13px/1.2 system-ui,sans-serif}
a:focus-visible{outline:3px solid var(--ink)!important;outline-offset:2px!important}
a:active{transform:translateY(2px);filter:brightness(.94)}
@media(hover:hover){a:hover{filter:brightness(1.06)}}
@media(max-width:679px){
:where(html){padding-top:max(8px,env(safe-area-inset-top));padding-inline:max(12px,env(safe-area-inset-left)) max(12px,env(safe-area-inset-right))}
h1{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.top{align-items:center;gap:4px 10px}
.lede{margin:0;font-size:21px}.sub{margin:0;font-size:13px;line-height:1.3}
.filter{padding:0;border-radius:14px}.filter label{gap:5px;padding:0 11px;font-size:14px}
.saved{margin-top:6px;padding:0;border:0;font-size:13px}
.saved.fresh{margin:0 0 -10px}
.jump{margin-top:6px}.jump p{font-size:13px;line-height:1.3}.jump div{margin-top:4px}.jump a{padding:0 8px;border-radius:12px;font-size:14px;line-height:44px}
.leads{gap:8px;margin-top:10px}
.lead,.focus{gap:6px;padding:10px 12px;border-radius:18px}
.lead>header{gap:10px}.tile,.focus .tile{width:36px;height:36px;font-size:14px}
h2,.focus h2{font-size:17px}.state{gap:6px;margin-top:1px;font-size:13px;line-height:1.3}.tag{padding:0 6px;font-size:12px}
.headline,.focus .headline{font-size:15px;line-height:1.3}
.progress{gap:10px;font-size:13px;line-height:1.2}.track,.focus .track{height:6px}
.next{font-size:14px;line-height:1.35}.next span{margin-right:6px}
.actions{gap:6px;margin-top:2px}.button,a.decide{min-height:44px;padding:6px 10px;border-radius:12px;font-size:15px}
p.decide{padding:8px 12px;border-radius:12px;font-size:15px}
.screens{margin-top:12px}
.dock{gap:6px;margin-top:10px;padding:6px 0 max(6px,env(safe-area-inset-bottom))}.dock>*{min-height:44px;border-radius:12px;font-size:15px}
}
@media(min-width:680px){.jump a{min-width:44px}.leads{grid-template-columns:1fr 1fr}.focus{grid-column:1/-1}.lead .actions{margin-top:auto}.lede{font-size:42px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}a:active{transform:none}}
@media(forced-colors:active){.jump a,.button,a.decide,.filter label:has(:checked){border:2px solid}.track i.on,.track b,.dot.working{background:CanvasText;forced-color-adjust:none}}
`;

export function renderStudio(input) {
  const snapshot = record(input);
  const origins = new Set(
    [snapshot.origin, snapshot.t3Url].flatMap((value) => httpsUrl(value)?.origin ?? []),
  );
  const projects = readProjects(snapshot, origins);
  const asking = projects.filter((project) => project.needsYou > 0).length;
  const silent = projects.some((project) => project.needsYou === null);
  const [lede, sub] = summary(projects);
  const filter = `<fieldset class="filter"><legend class="sr">Show projects</legend>
<label><input type="radio" name="show" id="show-all" checked>All <span>${projects.length}</span></label>
<label><input type="radio" name="show" id="show-needs">Needs me <span>${asking}</span></label></fieldset>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src '${AGE_SCRIPT_HASH}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" media="(prefers-color-scheme:light)" content="#eef2ef">
<meta name="theme-color" media="(prefers-color-scheme:dark)" content="#0f1512">
<title>Studio</title>
<style>${STYLE}</style>
</head>
<body>
<header><div class="top"><div><h1>Studio</h1>
<p class="lede">${lede}</p><p class="sub">${sub}</p></div>
${projects.length ? filter : ""}</div>
${freshness(snapshot, origins)}</header>
<main>
${
  projects.length
    ? `${jump(projects)}
<div class="leads">
${projects.map(card).join("\n")}
</div>
<p class="none">${silent ? "No items for you reported, but some projects did not report." : "Nothing needs you in this snapshot."}</p>`
    : ""
}
</main>
${screens(snapshot, origins)}
${dock(snapshot, origins)}
<script>${AGE_SCRIPT}</script>
</body>
</html>
`;
}
