# Realtime Chat

A real-time messenger: people sign up with their email (verified by a one-time code), find each other by name or email, chat one-to-one with text, photos, videos, voice notes and documents, follow each other and post status updates. There's also a support chat with you, answered from a private inbox. Built with React, TypeScript, Express, and Socket.IO. The browser client and server communicate over Socket.IO for live messaging. Built in [Google AI Studio](https://ai.studio/apps/b18a3770-12a6-4703-990c-34c43d026c8a). Suggested GitHub name: `realtime-chat-app`.

## How it works

- **Chats**: find anyone on the platform in the **People** tab (by name, full phone number or email) and message them. Typing, online / last seen, and read ticks work like you'd expect. Share photos, videos, voice notes and any document (up to 16 MB, set with `MAX_FILE_MB`).
- **Follow and Updates**: follow people from their profile or from People. The **Updates** tab shows status posts (text plus a photo or video) from you and everyone you follow. Profiles show followers, following and posts.
- **Users** open the site (`/`) and sign up with their email address (one account per email) and a **passkey**: their phone's or computer's fingerprint, face or screen lock. No email is sent and there is nothing to remember. Returning users tap **Continue with passkey**. People who prefer can use a number password (4 to 12 digits) with a hint instead; **Forgot password** shows the hint, and if an email provider and `APP_URL` are set they can also get a single-use reset link (30 minutes). Signed-in people can add a passkey for another device, or remove one, under ⋮ → Passkeys and sign-in. Wrong passwords are limited to 5 a minute per device and 10 per 15 minutes per account.
- **Online and activity** update live: someone is *online* while the app is open in front on one of their devices. After 15 seconds in the background (another tab, phone locked) or when they close it, others see *last seen*. Chats show *typing…* and *recording audio…* as it happens, and the Chats tab lists who is **Active now**.
- **You** open `/admin` (there's also an "Owner sign in" link on the chat page). The first time, you create your password right there. After that you sign in with it, and answer everyone from one inbox. You see who is online, who is typing, unread counts, and you get a sound and a desktop notification when a new message arrives.
- Visitors see whether you are online, when you are typing, and when you have seen their message. If you are away, their messages wait in your inbox until you sign in.
- Text, photos and voice notes work both ways. Light and dark mode on both sides.
- Conversations are saved to `data/chat-store.json` (or `CHAT_DATA_FILE`), so they survive a restart.

### Using your own backend (MasterAPI)

Set `MASTERAPI_URL` (for example `https://masterapi-main-h89a.onrender.com`) and `MASTERAPI_KEY` (the app key from the MasterAPI console, `mk_live_…`). Then:

- Accounts, chats between users, follows, status posts and the support chats are saved in MasterAPI's key-value store (`chat.auth`, `chat.social`, `chat.support`).
- Shared photos, videos, voice notes and documents are saved in MasterAPI Files, in the `chat-uploads/` folder (10 MB each, 100 MB per app by default on MasterAPI).
- Email sign-up codes can be sent and checked by MasterAPI's one-time codes, from your own Gmail. On MasterAPI's Render service, set up Gmail with the Gmail script (`GMAIL_SCRIPT_URL` + `GMAIL_SCRIPT_SECRET`, shown in the MasterAPI console under Services → Mail), because Render's free plan blocks Gmail's normal SMTP login. Configure Resend, Brevo, or SMTP on this app to send password-reset links. No verification code is shown in the browser or written to application logs if email delivery is unavailable.
- The key stays on this server; the browser never sees it.

In the MasterAPI console the app needs the **Settings & counters**, **Files** and **One-time codes** services turned on (new apps have them on).

### Passkeys

Passkeys work on the public https address of the app (and on `localhost` while developing); browsers don't allow them on plain http. They are tied to the domain people sign up on, so keep the same domain. If the app is reached through more than one address, list the extra ones in `PASSKEY_ORIGINS` (comma-separated, like `https://chat.example.com`).

### Profiles and appearance

At sign-up, after the password, people choose a name and can add a profile photo, a short "about" and where they are; all of these can be changed later in Edit profile. Photos are shrunk to 512px before upload. The palette icon opens Appearance: 8 colours, light or dark, and text size, saved on that device.

### Email verification and password resets

Configure a real email provider before launching. If delivery is unavailable, signup and password reset fail rather than exposing codes or reset links. Set `APP_URL` to the public HTTPS address of the deployed app; reset links are built from this value. MasterAPI can send signup verification codes, but password-reset links require EmailJS, Resend, Brevo, or SMTP.

| Service | What to set | Good for |
| --- | --- | --- |
| Brevo | `BREVO_API_KEY`, `EMAIL_FROM` (a sender you verified in Brevo) | Free 300 emails a day, no domain needed |
| MasterAPI | `MASTERAPI_URL`, `MASTERAPI_KEY` (Gmail set up on MasterAPI) | Email codes from your own Gmail, through your own backend |
| Gmail | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASS` (a Google [App password](https://myaccount.google.com/apppasswords)) | Free email, no domain needed, about 500 emails a day |
| EmailJS (used first when set) | `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, optional `EMAILJS_SERVICE_ID` (default `default_service`) | Sends codes and reset links from your own Gmail, free 200 emails a month. Template: To Email `{{to_email}}`, Subject `{{subject}}`, Content `{{message}}`. Turn on "Allow EmailJS API for non-browser applications" (Account > Security) |
| Resend | `RESEND_API_KEY`, `EMAIL_FROM` (an address on a domain you verified in Resend) | Transactional verification and reset emails |
| SMSPortal / Twilio | SMS provider settings | Legacy phone sign-in only when `ALLOW_PHONE_SIGNUP=true` |

Codes expire after 10 minutes, allow 5 wrong tries, can be resent after 30 seconds, and each address can get at most 5 codes an hour. Password reset links expire after 30 minutes and can only be used once.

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
