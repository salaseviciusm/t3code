# Studio

A phone page for one person's development work: direct leads, the items waiting for you, and one-tap links to T3, each board and the machine. It is a personal companion for this fork, separate from the T3 Code apps and packages.

```sh
node tools/studio/render.mjs < snapshot.json > index.html.new && mv index.html.new index.html
```

The temporary file keeps the last good page if a render fails. In code, `renderStudio(snapshot)` from `studio.mjs` returns the same HTML string and does no I/O. Node 24, no dependencies.

## Input

[`example.json`](example.json) is a complete fictional snapshot.

- `origin`, `t3Url`, `machineUrl`: https addresses. Links work only on the exact origins (host and port) of `origin` and `t3Url`.
- `boardsUrl`: optional. The board index that **Boards** opens. Without the field, Boards opens the root of `origin`. An unsafe or empty value disables Boards instead.
- `projectsUrl`, `issuesUrl`, `linearUrl`: optional. Small links to T3's own screens, below the projects. They carry no Linear data. A T3 issue link with `key=` is blocked as token-like, so link to the list.
- `updatedAt`: ISO time with a zone, such as `2026-12-22T17:40:00Z`.
- `freshOnLoad`, `refreshUrl`: optional, for a service that renders on every request. `freshOnLoad: true` replaces the snapshot label with "Updated … · Reload to refresh", linked to `refreshUrl` without its fragment. Send the page with `Cache-Control: no-store`. Leave both out of an exported file.
- `projects`: shown in order. The first is the focus.
  - `status`: `working`, `idle`, `waiting`, `stopped` or `unknown`.
  - `statusSource`: optional. `"WT"` shows the status as "WT activity: working", so nobody reads it as the state of the T3 conversation.
  - `next`: readable to 220 characters, WT's own limit. Longer text ends in "…".
  - `needsYou`: open items for you, whether decisions or physical actions. Their button opens `reviewUrl`, or `boardUrl` without one, in which case it replaces the separate **Board** button.
  - `steerUrl`: optional. **Steer** opens the session a lead already has, such as `<t3>/threads/<environment>/<thread>`. A T3 `/new` link here is blocked, because it would start a second session.
  - `projectUrl`: optional. **Open in T3**, or **Draft in T3** for a T3 `/new?prompt=…&repo=…` link, which only prepares an unsent message. Encode both values with `encodeURIComponent`.
  - The row above the cards, **Open a lead in T3**, lists each project whose `projectUrl`, or else `steerUrl`, is a thread on the origin of `t3Url`: `/threads/<environment>/<thread>` or `/<environment>/<thread>`. It drops any query, lists a shared thread once, and leaves out drafts and other pages. A URL does not reveal a subagent's thread, so supply only direct leads.
  - The first available of Steer, Open in T3, Board and Draft in T3 is the main button, so a new draft never outranks an existing session or board.
  - `done`, `total`: roadmap items. `total: 0` means no roadmap yet.
  - `accent`: optional `#rrggbb`, adjusted for contrast. `release: true` adds a Release tag.

Missing or malformed values are labelled as such on the page.

## Safe use

- Keep real snapshots and rendered pages out of Git, and host the page privately. It names your projects and hosts.
- All text is escaped. The page loads nothing, sends nothing, and its content policy allows only its own clock script.
- Links with a username, a pairing or sign-in path, a token-like parameter or a local path are blocked. A capability token inside an ordinary URL path cannot be recognised, so do not supply one.
- The same check reads the prompt and repository inside a draft link. A repository address with a login in it is blocked. So is a harmless one with a path part named exactly `auth`, `login`, `oauth` or `pair`, or a prompt containing `%`; the page then says "T3 link blocked".
- Local paths, URLs and token-like strings in text are hidden. This is a backstop, not a scrubber: a path with spaces is only hidden up to the first space. Supply short, clean sentences.

## Limits

- The page is never realtime. It shows its age, but only a new render updates it.
- Colours need Safari 17.5, Chrome 123 or newer.
- Inside a T3 visual reply it uses T3's theme, and the bottom shortcuts sit at the end of the page instead of staying on screen.

## Check

```sh
node --test tools/studio/studio.check.mjs
```
