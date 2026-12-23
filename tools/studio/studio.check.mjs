// Run with: node --test tools/studio/studio.check.mjs
// It uses node:test, so it is not named .test: the repo's Vitest run would collect it and fail.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";
import { AGE_SCRIPT, AGE_SCRIPT_HASH, renderStudio } from "./studio.mjs";

const example = JSON.parse(NodeFS.readFileSync(new URL("./example.json", import.meta.url), "utf8"));
const page = (project, top = {}) =>
  renderStudio({ ...example, projects: [{ ...example.projects[0], ...project }], ...top });
const body = (html) => html.slice(html.indexOf("<body>"));
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

NodeTest.test(
  "a normal snapshot shows leads in order, items for you, progress and one-tap links",
  () => {
    const html = renderStudio(example);
    const names = [...html.matchAll(/<h2[^>]*>([^<]*)/g)].map((match) => match[1]);
    NodeAssert.deepEqual(
      names,
      example.projects.map((project) => project.name),
    );
    NodeAssert.match(html, /class="lead focus"[^>]*aria-labelledby="lead-0"/);
    NodeAssert.match(html, /3 items need you/);
    NodeAssert.match(html, />See 1 item on the board</);
    NodeAssert.doesNotMatch(html, /decision/i);
    NodeAssert.match(page({ needsYou: 1 }), /1 item needs you[\s\S]*>Review 1 item</);
    NodeAssert.match(html, /In 2 of 5 projects/);
    NodeAssert.match(html, /<strong>7<\/strong> of 12/);
    NodeAssert.match(html, /22 Dec 2026, 17:40 UTC/);
    for (const url of [example.t3Url, example.machineUrl, example.boardsUrl]) {
      NodeAssert.ok(hrefs(html).includes(url), url);
    }
    NodeAssert.equal(renderStudio(example), html);
    const three = renderStudio({ ...example, projects: example.projects.slice(0, 3) });
    NodeAssert.equal(three.match(/<article/g).length, 3);
  },
);

NodeTest.test("Boards opens the named index, and the host root only when none was named", () => {
  const boards = (top) => {
    const nav = page({}, top).match(/<nav class="dock"[\s\S]*?<\/nav>/)[0];
    NodeAssert.equal(nav.match(/<a |<span>/g).length, 3);
    return nav.match(/href="([^"]*)">Boards</)?.[1] ?? null;
  };
  const root = `${example.origin}/`;
  NodeAssert.equal(boards({}), example.boardsUrl);
  NodeAssert.equal(boards({ boardsUrl: undefined }), root);
  for (const boardsUrl of ["https://evil.test/", "javascript:1", "", null, 7]) {
    NodeAssert.equal(boards({ boardsUrl }), null, String(boardsUrl));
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

NodeTest.test("Steer leads to the existing session, and a new draft never looks like one", () => {
  const steerUrl = `${T3}/threads/studio-mac/3f0c9a52-7d1e-4b86-9c55-0a1b2c3d4e5f`;
  const projectUrl = draftUrl("https://git.example.test/acme/lantern-bay.git");
  const calm = { needsYou: 0, reviewUrl: undefined, steerUrl: undefined };
  NodeAssert.deepEqual(labels({ steerUrl, projectUrl }), [
    "Review 2 items|decide",
    "Steer|button main",
    "Board|button",
    "Draft in T3|button",
  ]);
  NodeAssert.deepEqual(labels({ steerUrl, projectUrl: steerUrl, needsYou: 0 }), [
    "Steer|button main",
    "Open in T3|button",
    "Board|button",
    "Review|button",
  ]);
  NodeAssert.deepEqual(labels({ ...calm, projectUrl }), [
    "Board|button main",
    "Draft in T3|button",
  ]);
  NodeAssert.deepEqual(labels({ ...calm, projectUrl: steerUrl }), [
    "Open in T3|button main",
    "Board|button",
  ]);
  NodeAssert.equal(
    labels({ ...calm, projectUrl: `${T3}/projects/new` })[0],
    "Open in T3|button main",
  );
  NodeAssert.equal(buttons({ ...calm, steerUrl })[0][2], steerUrl);
  NodeAssert.doesNotMatch(page(calm), /Steer/);
  const duplicate = page({ ...calm, steerUrl: projectUrl });
  NodeAssert.match(duplicate, /Steer link blocked/);
  NodeAssert.doesNotMatch(duplicate, />Steer</);
});

NodeTest.test("the items button shares the action row and never repeats the board link", () => {
  const { boardUrl, projectUrl } = example.projects[0];
  NodeAssert.match(page({}), /<div class="actions"><a class="decide"/);
  NodeAssert.deepEqual(buttons({ reviewUrl: undefined, needsYou: 1 }), [
    ["See 1 item on the board", "decide", boardUrl],
    ["Open in T3", "button main", projectUrl],
  ]);
  NodeAssert.ok(labels({}).includes("Board|button"));
  NodeAssert.ok(labels({ reviewUrl: undefined, needsYou: null }).includes("Board|button"));
  const unlinked = { boardUrl: undefined, projectUrl: undefined, reviewUrl: undefined };
  NodeAssert.match(page({ ...unlinked, needsYou: 2 }), /<p class="decide">2 items for you</);
});

const jumpRow = (html) => html.match(/<nav class="jump"[\s\S]*?<\/nav>/)?.[0] ?? "";

NodeTest.test("the jump row opens every lead's T3 thread, above the first card", () => {
  const html = renderStudio(example);
  const row = jumpRow(html);
  NodeAssert.ok(html.indexOf(row) < html.indexOf("<article"));
  NodeAssert.deepEqual(
    [...row.matchAll(/<a href="([^"]*)" style="--tone:[^"]+">([^<]*)</g)].map(([, href, name]) => [
      name,
      href,
    ]),
    example.projects.map(({ id, name }) => [name, `${T3}/threads/studio-mac/${id}-lead`]),
  );
  const tones = (part) => part.match(/--tone:[^"]+/g);
  NodeAssert.deepEqual(tones(row), tones(html.slice(html.indexOf("<article"))));
  NodeAssert.doesNotMatch(row, / of 5</);
});

NodeTest.test("the jump row holds only real T3 threads, each once", () => {
  const jumps = (project, top) =>
    hrefs(jumpRow(page({ projectUrl: null, steerUrl: null, ...project }, top)));
  const thread = `${T3}/threads/studio-mac/lead`;
  NodeAssert.deepEqual(jumps({ projectUrl: thread }), [thread]);
  NodeAssert.deepEqual(jumps({ projectUrl: `${T3}/studio-mac/lead` }), [`${T3}/studio-mac/lead`]);
  NodeAssert.deepEqual(jumps({ projectUrl: `${thread}?prompt=Ship%20it#end` }), [thread]);
  NodeAssert.deepEqual(jumps({ projectUrl: draftUrl("acme/moss.git"), steerUrl: thread }), [
    thread,
  ]);
  for (const url of [
    draftUrl("acme/moss.git"),
    `${T3}/draft/0f3c`,
    `${T3}/%64raft/0f3c`,
    `${T3}/projects/moss`,
    `${T3}/settings/projects`,
    `${T3}/threads/studio-mac`,
    `${T3}/oauth/start`,
    `${T3}/threads/pair/x`,
    `${T3}/pair#token=ABC123`,
    `${T3}/`,
    "https://boards.example.test/threads/studio-mac/lead",
    "https://evil.test/threads/studio-mac/lead",
    "http://t3.example.test/threads/studio-mac/lead",
    "javascript:alert(1)",
  ]) {
    NodeAssert.deepEqual(jumps({ projectUrl: url, steerUrl: url }), [], url);
  }
  NodeAssert.deepEqual(jumps({ projectUrl: thread }, { t3Url: undefined }), []);

  const [first, second, third] = example.projects;
  const row = jumpRow(
    renderStudio({
      ...example,
      projects: [
        { ...first, projectUrl: thread },
        { ...second, projectUrl: `${T3}/studio-mac/%6Cead` },
        { ...third, projectUrl: null, steerUrl: null },
      ],
    }),
  );
  NodeAssert.deepEqual(hrefs(row), [thread]);
  NodeAssert.match(row, /1 of 3</);
});

NodeTest.test("a next step is readable to WT's 220 characters, and longer text is bounded", () => {
  const next = (value) => page({ next: value }).match(/<span>Next<\/span>([^<]*)/)[1];
  const hold = "Hold the release.";
  const full = `${"Check the harbour again. ".repeat(9).slice(0, 220 - hold.length - 1)} ${hold}`;
  NodeAssert.equal(full.length, 220);
  NodeAssert.equal(next(full), full);
  NodeAssert.equal([...next(`${full} More.`)].length, 220);
  NodeAssert.match(next("x ".repeat(5000)), /^.{1,219}…$/);
  const hidden = next(`/tmp ${full.slice(5)}`);
  NodeAssert.ok(hidden.startsWith("[path] ") && hidden.endsWith(hold));
});

NodeTest.test("status is called WT activity only when WT supplied it", () => {
  const state = (project) => page(project).match(/<p class="state">.*?<\/span>([^<]*)/)[1];
  NodeAssert.equal(state({ statusSource: "WT", status: "working" }), "WT activity: working");
  NodeAssert.equal(state({ statusSource: "WT", status: "busy" }), "WT activity: unknown");
  for (const statusSource of [undefined, null, "wt", "T3", ["WT"], "<b>WT</b>"]) {
    NodeAssert.equal(state({ statusSource, status: "working" }), "Working", String(statusSource));
  }
});

NodeTest.test("draft links keep ordinary repository names and refuse nested logins", () => {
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
    NodeAssert.equal(draft(repo), draftUrl(repo), repo);
  }
  const prompt = "Improve the profile: colours & spacing, then tell me what's next?";
  NodeAssert.equal(draft("acme/moss.git", prompt), draftUrl("acme/moss.git", prompt));
  for (const repo of [
    "https://user:pw@git.example.test/acme/moss.git",
    "https://pw@git.example.test/acme/moss.git",
    "ssh://git:pw@git.example.test/acme/moss.git",
    "https://git.example.test/acme/moss.git?access_token=abc",
    "/Users/someone/moss.git",
    "file:///srv/moss.git",
  ]) {
    NodeAssert.equal(draft(repo), undefined, repo);
  }
});

NodeTest.test("T3 screens are optional links outside the dock", () => {
  const html = renderStudio(example);
  const screens = html.match(/<nav class="screens"[\s\S]*?<\/nav>/)[0];
  NodeAssert.deepEqual(hrefs(screens), [example.projectsUrl, example.issuesUrl, example.linearUrl]);
  NodeAssert.match(screens, /T3 opens workspaces\. Linear tracks issues, if connected\./);
  const { projectsUrl: _projects, issuesUrl: _issues, linearUrl, ...plain } = example;
  NodeAssert.doesNotMatch(renderStudio(plain), /<nav class="screens"/);
  const one = renderStudio({ ...plain, linearUrl }).match(/<nav class="screens"[\s\S]*?<\/nav>/)[0];
  NodeAssert.deepEqual(hrefs(one), [linearUrl]);
});

NodeTest.test("only a page rendered per request offers a reload", () => {
  const refreshUrl = "https://boards.example.test/studio?view=phone#top";
  const fresh = renderStudio({ ...example, freshOnLoad: true, refreshUrl });
  NodeAssert.match(
    fresh,
    /Updated <time datetime="2026-12-22T17:40:00\.000Z">22 Dec 2026, 17:40 UTC</,
  );
  NodeAssert.match(
    fresh,
    /href="https:\/\/boards\.example\.test\/studio\?view=phone">Reload to refresh</,
  );
  NodeAssert.doesNotMatch(fresh, /Snapshot, not live|Saved </);
  for (const freshOnLoad of [undefined, false, "true", 1]) {
    NodeAssert.equal(renderStudio({ ...example, freshOnLoad, refreshUrl }), renderStudio(example));
  }
  NodeAssert.match(renderStudio(example), /Snapshot, not live<\/strong><span>Saved <time/);
  const bare = renderStudio({ ...example, freshOnLoad: true, updatedAt: "soon" });
  NodeAssert.match(bare, /Updated time unknown[\s\S]*<span>Reload to refresh<\/span>/);
});

NodeTest.test("absent values are named, never guessed", () => {
  const html = renderStudio({ projects: [{}] });
  for (const words of [
    "Unnamed project",
    "Status unknown",
    "No headline reported",
    "Roadmap not reported",
    "Items for you not reported",
    "No items for you reported",
    "Saved time unknown",
    "No board link",
  ]) {
    NodeAssert.ok(html.includes(words), words);
  }
  NodeAssert.doesNotMatch(html, /undefined|null|NaN|\[object/);
  NodeAssert.deepEqual(hrefs(html), []);
  NodeAssert.match(
    page({ status: "working", done: 0, total: 0 }),
    /working[\s\S]*No roadmap items yet/,
  );
  NodeAssert.match(page({ done: 9, total: 4 }), /Roadmap counts disagree/);
  NodeAssert.match(page({ needsYou: "3" }), /Items for you not reported/);
  for (const input of [undefined, null, [], "x", { projects: "x" }, { projects: [] }]) {
    NodeAssert.match(renderStudio(input), /No projects here/);
  }
  NodeAssert.match(renderStudio({ projects: [null, 4] }), /Unnamed project/);
});

NodeTest.test("markup in any field stays text", () => {
  const attack = `"><script>alert(1)</script><img src=x onerror='alert(1)'></style>`;
  const every = Object.fromEntries(Object.keys(example.projects[0]).map((key) => [key, attack]));
  const html = body(
    renderStudio({
      origin: attack,
      t3Url: attack,
      machineUrl: attack,
      updatedAt: attack,
      projects: [every],
    }),
  );
  NodeAssert.equal(html.match(/<script/g).length, 1);
  NodeAssert.doesNotMatch(html, /<img|<\/style/);
  NodeAssert.match(html, /&lt;script&gt;/);
  NodeAssert.doesNotMatch(page({ accent: "red;background:url(//evil.test)" }), /evil/);
});

NodeTest.test("only plain https links on the two supplied origins survive", () => {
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
    NodeAssert.deepEqual(hrefs(html), safe, String(url));
    NodeAssert.match(
      html,
      /Steer link blocked · T3 link blocked · Board link blocked · Review link blocked/,
    );
  }
  const good =
    "https://boards.example.test/files/0123456789abcdef0123456789abcdef.html?a=1&b=2#top";
  NodeAssert.ok(hrefs(page({ reviewUrl: good })).includes(good.replace("&", "&amp;")));
  const extras = ["boardsUrl", "projectsUrl", "issuesUrl", "linearUrl", "refreshUrl"];
  const shared = hrefs(page({}, Object.fromEntries(extras.map((key) => [key, null]))));
  for (const url of bad) {
    const top = Object.fromEntries(extras.map((key) => [key, url]));
    const html = page({}, { ...top, freshOnLoad: true });
    NodeAssert.deepEqual(hrefs(html), shared, String(url));
    for (const label of ["Projects", "Issues", "Linear"]) {
      NodeAssert.ok(html.includes(`${label} link blocked`), label);
    }
    NodeAssert.match(html, /Boards<small>link blocked/);
    NodeAssert.match(html, /Reload to refresh \(link blocked\)/);
  }
  const insecure = page({}, { origin: "http://boards.example.test", t3Url: "javascript:1" });
  NodeAssert.deepEqual(hrefs(insecure), []);
});

NodeTest.test("paths, links and tokens in text are hidden", () => {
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
    NodeAssert.doesNotMatch(html, /someone|plan\.md|ABC123|abcdef|private/, leak);
  }
  NodeAssert.doesNotMatch(body(page({ id: "/Users/someone/repo" })), /someone/);
  NodeAssert.match(page({ headline: "Try the and/or menu, 24/7" }), /Try the and\/or menu, 24\/7/);
});

NodeTest.test("the page is self-contained and runs only its own script", () => {
  const html = renderStudio(example);
  NodeAssert.equal(
    AGE_SCRIPT_HASH,
    `sha256-${NodeCrypto.createHash("sha256").update(AGE_SCRIPT).digest("base64")}`,
  );
  NodeAssert.ok(html.includes(`script-src '${AGE_SCRIPT_HASH}'`));
  NodeAssert.ok(html.includes(`<script>${AGE_SCRIPT}</script>`));
  NodeAssert.doesNotMatch(html, /\ssrc=|<link|<iframe|<form|url\(|@import|fetch\(/);
});

NodeTest.test("the CLI renders stdin and never echoes bad input", () => {
  const cli = (input) =>
    NodeChildProcess.spawnSync(
      process.execPath,
      [NodeURL.fileURLToPath(new URL("./render.mjs", import.meta.url))],
      {
        input,
        encoding: "utf8",
      },
    );
  NodeAssert.equal(cli(JSON.stringify(example)).stdout, renderStudio(example));
  for (const input of ["", "[]", '{"token":"ABC123"']) {
    const result = cli(input);
    NodeAssert.equal(result.status, 1);
    NodeAssert.equal(result.stdout, "");
    NodeAssert.doesNotMatch(result.stderr, /ABC123/);
  }
});
