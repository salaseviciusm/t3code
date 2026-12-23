// Run with: node --test tools/studio/studio.check.mjs
// It uses node:test, so it is not named .test: the repo's Vitest run would collect it and fail.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGE_SCRIPT, AGE_SCRIPT_HASH, renderStudio } from "./studio.mjs";

const example = JSON.parse(readFileSync(new URL("./example.json", import.meta.url), "utf8"));
const page = (project, top = {}) =>
  renderStudio({ ...example, projects: [{ ...example.projects[0], ...project }], ...top });
const body = (html) => html.slice(html.indexOf("<body>"));
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

test("a normal snapshot shows leads in order, decisions, progress and one-tap links", () => {
  const html = renderStudio(example);
  const names = [...html.matchAll(/<h2[^>]*>([^<]*)/g)].map((match) => match[1]);
  assert.deepEqual(names, example.projects.map((project) => project.name));
  assert.match(html, /class="lead focus"[^>]*aria-labelledby="lead-0"/);
  assert.match(html, /3 decisions need you/);
  assert.match(html, /In 2 of 5 projects/);
  assert.match(html, /<strong>7<\/strong> of 12/);
  assert.match(html, /22 Dec 2026, 17:40 UTC/);
  for (const url of [example.t3Url, example.machineUrl, example.boardsUrl]) {
    assert.ok(hrefs(html).includes(url), url);
  }
  assert.equal(renderStudio(example), html);
  const three = renderStudio({ ...example, projects: example.projects.slice(0, 3) });
  assert.equal(three.match(/<article/g).length, 3);
});

test("Boards opens the named index, and the host root only when none was named", () => {
  const boards = (top) => {
    const nav = page({}, top).match(/<nav class="dock"[\s\S]*?<\/nav>/)[0];
    assert.equal(nav.match(/<a |<span>/g).length, 3);
    return nav.match(/href="([^"]*)">Boards</)?.[1] ?? null;
  };
  const root = `${example.origin}/`;
  assert.equal(boards({}), example.boardsUrl);
  assert.equal(boards({ boardsUrl: undefined }), root);
  for (const boardsUrl of ["https://evil.test/", "javascript:1", "", null, 7]) {
    assert.equal(boards({ boardsUrl }), null, String(boardsUrl));
  }
});

const T3 = "https://t3.example.test";
const draftUrl = (repo, prompt = "Plan the next step") =>
  new URL(`${T3}/new?prompt=${encodeURIComponent(prompt)}&repo=${encodeURIComponent(repo)}`).href;
const buttons = (project) =>
  [
    ...page(project).matchAll(
      /<a class="(button main|button|decide)" href="([^"]*)"[^>]*>([^<]*)</g,
    ),
  ].map(([, kind, href, label]) => [label, kind, href.replaceAll("&amp;", "&")]);
const labels = (project) => buttons(project).map(([label, kind]) => `${label}|${kind}`);

test("Steer leads to the existing session, and a new draft never looks like one", () => {
  const steerUrl = `${T3}/threads/studio-mac/3f0c9a52-7d1e-4b86-9c55-0a1b2c3d4e5f`;
  const projectUrl = draftUrl("https://git.example.test/acme/lantern-bay.git");
  const calm = { needsYou: 0, reviewUrl: undefined, steerUrl: undefined };
  assert.deepEqual(labels({ steerUrl, projectUrl }), [
    "Review 2 decisions|decide",
    "Steer|button main",
    "Board|button",
    "Draft in T3|button",
  ]);
  assert.deepEqual(labels({ steerUrl, projectUrl: steerUrl, needsYou: 0 }), [
    "Steer|button main",
    "Open in T3|button",
    "Board|button",
    "Review|button",
  ]);
  assert.deepEqual(labels({ ...calm, projectUrl }), ["Board|button main", "Draft in T3|button"]);
  assert.deepEqual(labels({ ...calm, projectUrl: steerUrl }), [
    "Open in T3|button main",
    "Board|button",
  ]);
  assert.equal(labels({ ...calm, projectUrl: `${T3}/projects/new` })[0], "Open in T3|button main");
  assert.equal(buttons({ ...calm, steerUrl })[0][2], steerUrl);
  assert.doesNotMatch(page(calm), /Steer/);
  const duplicate = page({ ...calm, steerUrl: projectUrl });
  assert.match(duplicate, /Steer link blocked/);
  assert.doesNotMatch(duplicate, />Steer</);
});

test("draft links keep ordinary repository names and refuse nested logins", () => {
  const draft = (repo, prompt) =>
    buttons({ projectUrl: draftUrl(repo, prompt) }).find(([label]) => label === "Draft in T3")?.[2];
  for (const repo of [
    "acme/lantern-bay",
    "https://git.example.test/acme/lantern-bay.git",
    "https://git.example.test/acme/games/auth-service.git",
    "https://git.example.test/acme/login.git",
    "https://git.example.test/acme/design-tokens.git",
    "https://git.example.test/acme/profile.v2_ios.git",
    "ssh://git@git.example.test/acme/lantern-bay.git",
    "git@git.example.test:acme/lantern-bay.git",
  ]) {
    assert.equal(draft(repo), draftUrl(repo), repo);
  }
  const prompt = "Improve the profile: colours & spacing, then tell me what's next?";
  assert.equal(draft("acme/moss.git", prompt), draftUrl("acme/moss.git", prompt));
  for (const repo of [
    "https://user:pw@git.example.test/acme/moss.git",
    "https://pw@git.example.test/acme/moss.git",
    "ssh://git:pw@git.example.test/acme/moss.git",
    "https://git.example.test/acme/moss.git?access_token=abc",
    "/Users/someone/moss.git",
    "file:///srv/moss.git",
  ]) {
    assert.equal(draft(repo), undefined, repo);
  }
});

test("T3 screens are optional links outside the dock", () => {
  const html = renderStudio(example);
  const screens = html.match(/<nav class="screens"[\s\S]*?<\/nav>/)[0];
  assert.deepEqual(hrefs(screens), [example.projectsUrl, example.issuesUrl, example.linearUrl]);
  assert.match(screens, /T3 opens workspaces\. Linear tracks issues, if connected\./);
  const { projectsUrl, issuesUrl, linearUrl, ...plain } = example;
  assert.doesNotMatch(renderStudio(plain), /<nav class="screens"/);
  const one = renderStudio({ ...plain, linearUrl }).match(/<nav class="screens"[\s\S]*?<\/nav>/)[0];
  assert.deepEqual(hrefs(one), [linearUrl]);
});

test("only a page rendered per request offers a reload", () => {
  const refreshUrl = "https://boards.example.test/studio?view=phone#top";
  const fresh = renderStudio({ ...example, freshOnLoad: true, refreshUrl });
  assert.match(fresh, /Updated <time datetime="2026-12-22T17:40:00\.000Z">22 Dec 2026, 17:40 UTC</);
  assert.match(fresh, /href="https:\/\/boards\.example\.test\/studio\?view=phone">Reload to refresh</);
  assert.doesNotMatch(fresh, /Snapshot, not live|Saved </);
  for (const freshOnLoad of [undefined, false, "true", 1]) {
    assert.equal(renderStudio({ ...example, freshOnLoad, refreshUrl }), renderStudio(example));
  }
  assert.match(renderStudio(example), /Snapshot, not live<\/strong><span>Saved <time/);
  const bare = renderStudio({ ...example, freshOnLoad: true, updatedAt: "soon" });
  assert.match(bare, /Updated time unknown[\s\S]*<span>Reload to refresh<\/span>/);
});

test("absent values are named, never guessed", () => {
  const html = renderStudio({ projects: [{}] });
  for (const words of [
    "Unnamed project",
    "Status unknown",
    "No headline reported",
    "Roadmap not reported",
    "Decisions not reported",
    "No decisions reported",
    "Saved time unknown",
    "No board link",
  ]) {
    assert.ok(html.includes(words), words);
  }
  assert.doesNotMatch(html, /undefined|null|NaN|\[object/);
  assert.deepEqual(hrefs(html), []);
  assert.match(page({ status: "working", done: 0, total: 0 }), /Working[\s\S]*No roadmap items yet/);
  assert.match(page({ done: 9, total: 4 }), /Roadmap counts disagree/);
  assert.match(page({ needsYou: "3" }), /Decisions not reported/);
  for (const input of [undefined, null, [], "x", { projects: "x" }, { projects: [] }]) {
    assert.match(renderStudio(input), /No projects here/);
  }
  assert.match(renderStudio({ projects: [null, 4] }), /Unnamed project/);
});

test("markup in any field stays text", () => {
  const attack = `"><script>alert(1)</script><img src=x onerror='alert(1)'></style>`;
  const every = Object.fromEntries(Object.keys(example.projects[0]).map((key) => [key, attack]));
  const html = body(
    renderStudio({ origin: attack, t3Url: attack, machineUrl: attack, updatedAt: attack, projects: [every] }),
  );
  assert.equal(html.match(/<script/g).length, 1);
  assert.doesNotMatch(html, /<img|<\/style/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(page({ accent: "red;background:url(//evil.test)" }), /evil/);
});

test("only plain https links on the two supplied origins survive", () => {
  const bad = [
    "javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,x",
    "http://boards.example.test/x",
    "//boards.example.test/x",
    "https://evil.test/x",
    "https://boards.example.test.evil.test/x",
    "https://boards.example.test:8443/x",
    "https://boards.example.test@evil.test/x",
    "https://user:pw@boards.example.test/x",
    "https://t3.example.test/pair#token=ABC123",
    "https://t3.example.test/%70air",
    "https://boards.example.test/x?access_token=abc",
    "https://boards.example.test/x?%6bey=abc",
    "https://boards.example.test/x#/route?code=abc",
    "https://boards.example.test/x?v=0123456789abcdef0123456789abcdef",
    "https://boards.example.test/x?file=/Users/someone/notes",
    "https://boards.example.test/%E0%A4%A",
    { toString: () => "https://boards.example.test/x" },
  ];
  const safe = hrefs(page({ boardUrl: null, projectUrl: null, reviewUrl: null, steerUrl: null }));
  for (const url of bad) {
    const html = page({ boardUrl: url, projectUrl: url, reviewUrl: url, steerUrl: url });
    assert.deepEqual(hrefs(html), safe, String(url));
    assert.match(html, /Steer link blocked · T3 link blocked · Board link blocked · Review link blocked/);
  }
  const good = "https://boards.example.test/files/0123456789abcdef0123456789abcdef.html?a=1&b=2#top";
  assert.ok(hrefs(page({ reviewUrl: good })).includes(good.replace("&", "&amp;")));
  const extras = ["boardsUrl", "projectsUrl", "issuesUrl", "linearUrl", "refreshUrl"];
  const shared = hrefs(page({}, Object.fromEntries(extras.map((key) => [key, null]))));
  for (const url of bad) {
    const top = Object.fromEntries(extras.map((key) => [key, url]));
    const html = page({}, { ...top, freshOnLoad: true });
    assert.deepEqual(hrefs(html), shared, String(url));
    for (const label of ["Projects", "Issues", "Linear"]) {
      assert.ok(html.includes(`${label} link blocked`), label);
    }
    assert.match(html, /Boards<small>link blocked/);
    assert.match(html, /Reload to refresh \(link blocked\)/);
  }
  const insecure = page({}, { origin: "http://boards.example.test", t3Url: "javascript:1" });
  assert.deepEqual(hrefs(insecure), []);
});

test("paths, links and tokens in text are hidden", () => {
  const leaks = [
    "/Users/someone/secret-app",
    "~/notes/plan.md",
    "C:\\Users\\someone",
    "file:///private/x",
    "https://t3.example.test/pair#token=ABC123",
    "ghp_abcdefghijklmnopqrstuvwxyz012345",
    "gh\u200bp_abcdefghijklmnopqrstuvwxyz012345",
    "token=ABC123",
    "Bearer ABC123",
    "0123456789abcdef0123456789abcdef",
  ];
  for (const leak of leaks) {
    const html = body(page({ name: `A ${leak}`, headline: `Saved (${leak}`, next: leak }));
    assert.doesNotMatch(html, /someone|plan\.md|ABC123|abcdef|private/, leak);
  }
  assert.doesNotMatch(body(page({ id: "/Users/someone/repo" })), /someone/);
  assert.match(page({ headline: "Try the and/or menu, 24/7" }), /Try the and\/or menu, 24\/7/);
});

test("the page is self-contained and runs only its own script", () => {
  const html = renderStudio(example);
  assert.equal(
    AGE_SCRIPT_HASH,
    `sha256-${createHash("sha256").update(AGE_SCRIPT).digest("base64")}`,
  );
  assert.ok(html.includes(`script-src '${AGE_SCRIPT_HASH}'`));
  assert.ok(html.includes(`<script>${AGE_SCRIPT}</script>`));
  assert.doesNotMatch(html, /\ssrc=|<link|<iframe|<form|url\(|@import|fetch\(/);
});

test("the CLI renders stdin and never echoes bad input", () => {
  const cli = (input) =>
    spawnSync(process.execPath, [fileURLToPath(new URL("./render.mjs", import.meta.url))], {
      input,
      encoding: "utf8",
    });
  assert.equal(cli(JSON.stringify(example)).stdout, renderStudio(example));
  for (const input of ["", "[]", '{"token":"ABC123"']) {
    const result = cli(input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /ABC123/);
  }
});
