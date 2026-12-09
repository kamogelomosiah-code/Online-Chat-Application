# Realtime Chat

A real-time messenger: people sign up with their phone number or email (we send them a one-time code), find each other by name, number or email, chat one-to-one with text, photos, videos, voice notes and documents, follow each other and post status updates. There's also a support chat with you, answered from a private inbox. Built with React, TypeScript, Express, and Socket.IO. The browser client and server communicate over Socket.IO for live messaging. Built in [Google AI Studio](https://ai.studio/apps/b18a3770-12a6-4703-990c-34c43d026c8a). Suggested GitHub name: `realtime-chat-app`.

## How it works

- **Chats**: find anyone on the platform in the **People** tab (by name, full phone number or email) and message them. Typing, online / last seen, and read ticks work like you'd expect. Share photos, videos, voice notes and any document (up to 16 MB, set with `MAX_FILE_MB`).
- **Follow and Updates**: follow people from their profile or from People. The **Updates** tab shows status posts (text plus a photo or video) from you and everyone you follow. Profiles show followers, following and posts.
- **Users** open the site (`/`) and sign up with their email address (one account per email). We email them a 6-digit code; once they type it in they pick a profile name and can chat. Signing in again later (on any device) works the same way, with the same number or email.
- **You** open `/admin` (there's also an "Owner sign in" link on the chat page). The first time, you create your password right there. After that you sign in with it, and answer everyone from one inbox. You see who is online, who is typing, unread counts, and you get a sound and a desktop notification when a new message arrives.
- Visitors see whether you are online, when you are typing, and when you have seen their message. If you are away, their messages wait in your inbox until you sign in.
- Text, photos and voice notes work both ways. Light and dark mode on both sides.
- Conversations are saved to `data/chat-store.json` (or `CHAT_DATA_FILE`), so they survive a restart.

### Using your own backend (MasterAPI)

Set `MASTERAPI_URL` (for example `https://masterapi-main-h89a.onrender.com`) and `MASTERAPI_KEY` (the app key from the MasterAPI console, `mk_live_…`). Then:

- Accounts, chats between users, follows, status posts and the support chats are saved in MasterAPI's key-value store (`chat.auth`, `chat.social`, `chat.support`).
- Shared photos, videos, voice notes and documents are saved in MasterAPI Files, in the `chat-uploads/` folder (10 MB each, 100 MB per app by default on MasterAPI).
- Email sign-up codes are sent and checked by MasterAPI's one-time codes, from your own Gmail. On MasterAPI's Render service, set up Gmail with the Gmail script (`GMAIL_SCRIPT_URL` + `GMAIL_SCRIPT_SECRET`, shown in the MasterAPI console under Services → Mail), because Render's free plan blocks Gmail's normal SMTP login. Until email works on MasterAPI the app stays in test mode. If `RESEND_API_KEY` is set on this server, Resend sends the codes instead.
- The key stays on this server; the browser never sees it.

In the MasterAPI console the app needs the **Settings & counters**, **Files** and **One-time codes** services turned on (new apps have them on).

### Accounts: sign up, log in, forgot password

- **Sign up:** email, then the 6-digit code we email, then a profile: name and password (required), photo, about and location (optional). One account per email.
- **Log in:** email and password.
- **Forgot password:** email, then the emailed code, then a new password. Other devices are signed out.
- Accounts made before passwords existed set one with Forgot password.
- If the email service is set up but can't send yet, brand-new sign-ups see their code on screen; password resets never do.
- Everyone can pick a colour, light or dark, and text size under Appearance (the palette icon). It's saved on their device.

### Sending the sign-up codes (email and SMS)

Without any of the settings below the site runs in **test mode**: the code is shown on the sign-up screen (and written to the server log). That means anyone can sign up with any number, so set up a real service before launching, or set `SHOW_CODES_ON_SCREEN=false` to only log the code.

| Service | What to set | Good for |
| --- | --- | --- |
| Brevo | `BREVO_API_KEY`, `EMAIL_FROM` (a sender you verified in Brevo) | Free 300 emails a day, no domain needed |
| MasterAPI | `MASTERAPI_URL`, `MASTERAPI_KEY` (Gmail set up on MasterAPI) | Email codes from your own Gmail, through your own backend |
| Gmail | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` (a Google [App password](https://myaccount.google.com/apppasswords)) | Free email, no domain needed, about 500 emails a day |
| EmailJS (used first when set) | `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, optional `EMAILJS_SERVICE_ID` (default `default_service`) | Sends from your own Gmail, free 200 emails a month. Template must send To `{{to_email}}` and show `{{code}}`. Turn on "Allow EmailJS API for non-browser applications" (Account > Security) |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM` (an address on a domain you verified in Resend) | Free 3,000 emails a month. Until a domain is verified, Resend only delivers to your own Resend login email; everyone else gets the code on screen |
| SMSPortal | `SMSPORTAL_CLIENT_ID`, `SMSPORTAL_SECRET` | SMS in South Africa, pay as you go in rand |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID` | SMS worldwide |

Codes expire after 10 minutes, allow 5 wrong tries, can be resent after 30 seconds, and each number or email can get at most 5 codes an hour (SMS costs money, so this stops abuse).

Accounts, chats between users, follows, posts and shared files are saved in MongoDB when `MONGODB_URI` is set (a free [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) cluster holds 512 MB, files included). Otherwise they go to `data/accounts.json`, `data/social.json` and `data/uploads/` on the server's disk, which hosts like Render's free plan wipe on every restart.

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
- `src/VisitorChat.tsx` — `/`: sign up, then the messenger
- `src/MainApp.tsx` — the messenger: Chats, Updates and People tabs, chats, profiles
- `src/app/` — feed, people search, profile screens
- `src/OwnerApp.tsx` — owner sign in and inbox (`/admin`)
- `src/components/` — shared avatar, message list and message composer
- `server.ts` — Express + Socket.IO server
- `server/store.ts` — saves conversations, settings and owner sessions to a JSON file
- `server/auth.ts` — accounts, one-time codes and sign-in sessions
- `server/notify.ts` — sends codes by email (Gmail/SMTP, Resend) or SMS (SMSPortal, Twilio)
- `server/persist.ts` — saves accounts, chats and posts to MasterAPI, MongoDB or a JSON file
- `server/masterapi.ts` — server-side client for MasterAPI
- `server/social.ts` — chats between users, follows, status posts
- `server/files.ts` — shared files, in MongoDB (GridFS) or on disk
- `index.html` — frontend entry document
