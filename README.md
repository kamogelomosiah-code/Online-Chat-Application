# Realtime Chat

A real-time chat for your website: people sign up with their phone number or email (we send them a one-time code), then chat with you live while you answer from a private inbox. Built with React, TypeScript, Express, and Socket.IO. The browser client and server communicate over Socket.IO for live messaging. Built in [Google AI Studio](https://ai.studio/apps/b18a3770-12a6-4703-990c-34c43d026c8a). Suggested GitHub name: `realtime-chat-app`.

## How it works

- **Users** open the site (`/`) and sign up with a mobile number or email. We send a 6-digit code there; once they type it in they pick a profile name and can chat. Signing in again later (on any device) works the same way, with the same number or email.
- **You** open `/admin` (there's also an "Owner sign in" link on the chat page). The first time, you create your password right there. After that you sign in with it, and answer everyone from one inbox. You see who is online, who is typing, unread counts, and you get a sound and a desktop notification when a new message arrives.
- Visitors see whether you are online, when you are typing, and when you have seen their message. If you are away, their messages wait in your inbox until you sign in.
- Text, photos and voice notes work both ways. Light and dark mode on both sides.
- Conversations are saved to `data/chat-store.json` (or `CHAT_DATA_FILE`), so they survive a restart.

### Sending the sign-up codes (email and SMS)

Without any of the settings below the site still works: each code is written to the server log (on Render: your service > **Logs**). Set `SHOW_CODES_ON_SCREEN=true` while testing to see the code on screen instead.

| Service | What to set | Good for |
| --- | --- | --- |
| Gmail | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` (a Google [App password](https://myaccount.google.com/apppasswords)) | Free email, no domain needed, about 500 emails a day |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM` | Email from your own domain |
| SMSPortal | `SMSPORTAL_CLIENT_ID`, `SMSPORTAL_SECRET` | SMS in South Africa, pay as you go in rand |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID` | SMS worldwide |

Codes expire after 10 minutes, allow 5 wrong tries, can be resent after 30 seconds, and each number or email can get at most 5 codes an hour (SMS costs money, so this stops abuse).

Accounts are saved in MongoDB when `MONGODB_URI` is set (a free [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) cluster is enough), otherwise in `data/accounts.json` (or `AUTH_DATA_FILE`).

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

- `src/SignUp.tsx` — sign up: phone or email, 6-digit code, profile name
- `src/VisitorChat.tsx` — the user's chat page (`/`)
- `src/OwnerApp.tsx` — owner sign in and inbox (`/admin`)
- `src/components/` — shared avatar, message list and message composer
- `server.ts` — Express + Socket.IO server
- `server/store.ts` — saves conversations, settings and owner sessions to a JSON file
- `server/auth.ts` — accounts, one-time codes and sign-in sessions
- `server/notify.ts` — sends codes by email (Gmail/SMTP, Resend) or SMS (SMSPortal, Twilio)
- `server/persist.ts` — saves accounts to MongoDB or a JSON file
- `index.html` — frontend entry document
