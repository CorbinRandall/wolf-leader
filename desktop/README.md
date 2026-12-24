# Wolf Leader app: in a browser, or on the desktop

One app from one codebase. Its main home is **the server**: the same core and screens run next
to the hub and you open them in any browser, phone included. The AI tools run on the server too,
on the projects' own git repos. The desktop build (Windows, Mac, Linux) is the same app in a
window, for working on files on your own computer. Both follow the Mac app
(`installer/mac/WolfLeaderApp`) screen for screen.

## Layout

| Folder | What it is |
|---|---|
| `src/core/` | Everything that isn't a screen: finding the AI tools, talking to each one (Claude, Codex, and the Agent Client Protocol for the rest), chats, and hub sync. Plain Node, no Electron. |
| `src/main/` | The app window and the list of requests the screens can make of the core. |
| `src/core/handlers.ts` | The requests the screens can make of the core, shared by the window and the web server. |
| `src/main/` | The desktop window, and the few requests only a desktop has (picking files, opening links). |
| `src/server/` | The web server: serves the screens and answers the same requests over HTTP and server-sent events. |
| `src/web/` | The browser's side of that door (`window.wolf`), plus uploads and downloads. |
| `src/ui/` | The screens (React): sidebar, chat deck, projects (focus, board, all), project page, search, library, settings. |

Chats are stored in the same form the Mac app uses and synced through the hub, so a chat
started in either app continues in the other.

## Run it on a server

```bash
docker build -f Dockerfile.web -t wolfleader-web .
docker run -d -p 127.0.0.1:6977:6977 -v /srv/wolf-web:/data \
  -e WOLF_HUB_URL=http://<hub>:6971 -e WOLF_WEB_USERS=<your tailscale login> wolfleader-web
```

Put it behind `tailscale serve` (or another proxy that sets `Tailscale-User-Login`) and route
`/` and `/app/*` to it; everything else (`/api`, `/mcp`, `/health`) stays on the hub. Then open
Settings › AI tools in the browser to sign in to each AI tool once, on the server. Settings:

| Variable | What it does |
|---|---|
| `WOLF_HUB_URL` / `WOLF_MCP_URL` | The hub as the server reaches it. MCP defaults to the hub's port + 1. |
| `WOLF_WEB_USERS` | Tailscale logins allowed in, comma separated. Empty lets in anyone who can reach it. |
| `WOLF_WEB_FALLBACK` | Where everyone else who opens `/` is sent (e.g. `/classic`, the hub's own page). |
| `WOLF_PERSON` | Whose profile chats start with, until it's changed in Settings. |
| `WOLF_GIT_WORKSPACES` | `1` (default): each project's chats work in a clone of its hub repo, committed and pushed after every turn. |
| `WOLF_DEVICE_NAME` | How chats from the server are labelled. |

Locally: `WOLF_HUB_URL=http://127.0.0.1:6971 npm run serve`, then open http://127.0.0.1:6977.

## Run it on the desktop

```bash
npm install
npm start
```

## Check the screens without clicking

```bash
WOLF_SHOTS=/tmp/shots WOLF_ROUTES="home,projects,project:7,settings:hub" npx electron .
```

It saves a picture of each screen and quits. Add
`WOLF_TEST_SEND="claude|say hello"` to run one real chat first and picture that too.
GitHub does this on a fresh Windows machine for every change (`.github/workflows/desktop.yml`).

## Build the downloads

```bash
npm run dist:win     # Windows installer
npm run dist:mac     # Mac disk image
npm run dist:linux   # Linux AppImage
```

## Not here (the Mac app has them)

Screen control (Peekaboo drives the Mac itself), the Mac's own updater, and pushing skills into
the AI tools on your computer. In a browser, voice uses the browser's dictation and speech, and
"share my screen" sends pictures of the screen you pick.
