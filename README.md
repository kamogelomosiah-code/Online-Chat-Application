# Realtime Chat

A real-time chat for your website: visitors start a conversation, and you answer them live from a private inbox. Built with React, TypeScript, Express, and Socket.IO. The browser client and server communicate over Socket.IO for live messaging. Built in [Google AI Studio](https://ai.studio/apps/b18a3770-12a6-4703-990c-34c43d026c8a). Suggested GitHub name: `realtime-chat-app`.

## How it works

- **Visitors** open the site (`/`), enter their name (email is optional) and chat with you live. Their conversation is remembered on their device, so they can come back to it later.
- **You** open `/admin` (there's also an "Owner sign in" link on the chat page). The first time, you create your password right there. After that you sign in with it, and answer everyone from one inbox. You see who is online, who is typing, unread counts, and you get a sound and a desktop notification when a new message arrives.
- Visitors see whether you are online, when you are typing, and when you have seen their message. If you are away, their messages wait in your inbox until you sign in.
- Text, photos and voice notes work both ways. Light and dark mode on both sides.
- Conversations are saved to `data/chat-store.json` (or `CHAT_DATA_FILE`), so they survive a restart.

### Owner settings

| Variable | What it does |
| --- | --- |
| `OWNER_PASSWORD` | Optional. If set, this is the password for `/admin`. If not, you create a password the first time you open `/admin`, and can change it later in Settings. |
| `OWNER_NAME` | Name visitors see. You can change it later in the inbox settings. |
| `WELCOME_MESSAGE` | First message visitors see. Also editable in the inbox settings. |
| `CHAT_DATA_FILE` | Where conversations are stored. Defaults to `data/chat-store.json`. |
| `PORT` | Server port, defaults to 3000. |

> On hosts with a temporary disk (for example Cloud Run), point `CHAT_DATA_FILE` at a mounted volume, or conversations are lost when the server restarts.

## Requirements

- Node.js 18 or newer
- npm

## Getting started

```bash
npm install
npm run dev
```

The development command starts the TypeScript server and the Vite-powered frontend. If the project needs environment values, copy `.env.example` to `.env` and configure them locally. Never commit credentials.

## Production build

```bash
npm run build
npm start
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the development server |
| `npm run build` | Build the frontend and server bundle |
| `npm start` | Start the built server |
| `npm run lint` | Run the TypeScript check |

## Tech stack

React · TypeScript · Vite · Express · Socket.IO

## Project layout

- `src/VisitorChat.tsx` — the visitor chat page (`/`)
- `src/OwnerApp.tsx` — owner sign in and inbox (`/admin`)
- `src/components/` — shared avatar, message list and message composer
- `server.ts` — Express + Socket.IO server
- `server/store.ts` — saves conversations, settings and owner sessions to a JSON file
- `index.html` — frontend entry document
