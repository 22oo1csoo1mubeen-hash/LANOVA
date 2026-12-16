<div align="center">

# 🟢 LANOVA

### Real-time messaging, built for your network.

**A responsive one-to-one chat app with a vivid lime-green theme, instant updates, and persistent conversations.**

![React](https://img.shields.io/badge/React-19-9ACD32?logo=react&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-9ACD32?logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-9ACD32?logo=mongodb&logoColor=white)
![WebSockets](https://img.shields.io/badge/Updates-WebSocket-9ACD32)

</div>

LANOVA is a private, real-time messaging application for desktop and mobile browsers. The frontend is a React/Vite app; the backend provides an authenticated REST API and WebSocket server; MongoDB stores accounts, conversations, and messages.

> **Current scope:** private one-to-one conversations. Group chats and voice/video calls are not currently included.

## Contents

- [Features](#features)
- [How message history works](#how-message-history-works)
- [Architecture](#architecture)
- [Run locally](#run-locally)
- [Deploy](#deploy)
- [Environment variables](#environment-variables)
- [API overview](#api-overview)
- [Real-time events](#real-time-events)
- [Tests and quality checks](#tests-and-quality-checks)
- [Project structure](#project-structure)

## Features

### Accounts and sessions

- Create an account and sign in with a username and password.
- Protected chat and network pages; passwords are hashed by the backend.
- A remembered session survives page reloads and browser restarts in the same browser profile. Sign out explicitly on shared devices.
- Authentication uses a JWT. Its lifetime is controlled by `JWT_EXPIRES_IN`; the backend code defaults to 30 days when that variable is unset. An expired token requires signing in again.

### Messaging

- Send and receive text messages in real time.
- Share images and general files, with upload limits of **10 MB per image** and **100 MB per file**.
- Drop files into the conversation or paste supported images from the clipboard.
- Open shared images in a viewer and download attachments.
- Web links in messages are clickable.
- Search the full conversation history, including older messages not currently loaded, navigate paged results, and jump to a match with surrounding context.
- Export the complete message history as a text transcript.
- Delete an individual message (replaces it with a `"You deleted this message"` / `"This message was deleted"` notice and removes any attached media from disk and MongoDB GridFS) or clear the entire conversation.

### Message interactions

- See a floating, animated typing indicator in the conversation.
- Swipe a message to reply, or open its actions with a long press/right-click.
- Reply to a message while keeping the text currently in the composer.
- React with quick emojis or open the full emoji picker. A participant can use multiple different reactions on one message; selecting the same reaction again removes that reaction.
- Copy message text from the message actions menu.
- Edit your own messages.
- See message delivery and read receipts.

### Presence, notifications, and conversation settings

- Strict on-screen presence: users show as **Online** only while LANOVA is actively open and focused on-screen; switching tabs, opening Recent Apps, minimizing, or switching apps sets them offline immediately with their last-active time.
- Cumulative, privacy-safe Web Push alerts (opt-in via the header **Alerts** button): notifies users only when LANOVA is not open on-screen, combining multiple unread messages into one notification (e.g., `"You have 3 new messages"`) without exposing message text or sender names. *(On iPhone/iPad, install via **Share → Add to Home Screen** first to enable push notifications.)*
- Set or remove a shared wallpaper for a conversation. Either participant can change it; updates are synchronized to both participants and persist across devices.
- Find users with the user-list search; view contact information, copy usernames, and open or delete a chat from the user menu.

### Responsive interface and network information

- Mobile-friendly and desktop layouts, including touch-friendly message actions.
- A protected network page displays server, client, interface, active-user, and database connection information.
- A health endpoint reports backend and database availability.

## How message history works

LANOVA loads recent messages in pages instead of fetching an entire conversation every time:

- The default history request returns up to **50** recent messages.
- A request can return at most **100** messages per page.
- Scroll upward to fetch older messages using a message cursor.
- The app does not impose a fixed total message-count limit. Practical capacity depends on MongoDB storage, media usage, and the database plan. If the database reaches its storage limit, new writes or uploads may fail until capacity is freed or increased.

Message history is stored in MongoDB. Uploaded media is persisted in MongoDB GridFS and may also be cached on the backend's local disk.

## Architecture

| Part | Technology | Responsibility |
| --- | --- | --- |
| Frontend | React, Vite, React Router | Landing/auth screens, chat UI, and network information page |
| Backend | Node.js, Express | Authentication, REST API, uploads, and health/network endpoints |
| Real-time transport | WebSocket (`ws`) | Messages, typing state, receipts, presence, and shared-wallpaper updates |
| Database | MongoDB, Mongoose | User accounts, messages, receipts, conversation settings, and push subscriptions |
| Media storage | MongoDB GridFS | Persistent images, files, and shared wallpapers |
| Push notifications | Web Push (VAPID), Service Worker, PWA Manifest | Cumulative generic alerts when LANOVA is not open on-screen |

For hosted use, LANOVA is structured as a monorepo with separate deployment roots: `frontend/` for Vercel and `backend/` for Render. It can also be run locally; a local backend can be reached by other devices on the same network when the host firewall allows it.

## Run locally

### Requirements

- Node.js 20.19+ (or 22.12+) and npm
- MongoDB, either local or hosted

### 1. Get the code

```sh
git clone https://github.com/22oo1csoo1mubeen-hash/LANOVA.git
cd LANOVA
```

### 2. Configure and run the backend

```sh
cd backend
npm install
```

From the `backend/` directory, copy `.env.example` to `.env`. Set `MONGO_URI` to your MongoDB connection string and replace `JWT_SECRET` with a long, unique secret. Then start the API:

```sh
npm start
```

The local API is available at `http://localhost:5000`; its WebSocket endpoint is `ws://localhost:5000/ws`.

### 3. Configure and run the frontend

In a second terminal:

```sh
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. For another device on the same LAN, open the Vite server using the host machine's LAN address and ensure that the required ports are allowed through its firewall.

## Deploy

Configure these as **separate services**:

### Vercel — frontend

- **Root Directory:** `frontend`
- **Framework preset:** Vite
- **Build command:** `npm run build`
- **Output directory:** `dist`
- Set `VITE_API_URL` to the backend's public origin, for example `https://your-lanova-api.onrender.com` (without a trailing slash).

### Render — backend

- **Root Directory:** `backend`
- **Build command:** `npm install`
- **Start command:** `npm start`
- Set the backend environment variables listed below.
- Set `CLIENT_URL` to the deployed frontend origin, such as `https://your-lanova-app.vercel.app`.

### MongoDB

Set `MONGO_URI` on the backend to the connection string for the database LANOVA should use. Keep credentials and secrets in hosting-provider environment settings; never commit them to the repository. Confirm that the MongoDB network access rules allow connections from the backend host.

## Environment variables

| Variable | Service | Description |
| --- | --- | --- |
| `MONGO_URI` | Backend | MongoDB connection string. Local default in code: `mongodb://127.0.0.1:27017/lanova`. |
| `JWT_SECRET` | Backend | Private signing secret for authentication tokens. Use a strong random value. |
| `JWT_EXPIRES_IN` | Backend | JWT lifetime accepted by the `jsonwebtoken` library, for example `30d`. Defaults to `30d` when unset; the checked-in backend sample explicitly sets `1d`. |
| `CLIENT_URL` | Backend | Comma-separated allowed frontend origins. Set this to the deployed Vercel origin. |
| `PORT` | Backend | HTTP port. Defaults to `5000` locally; Render provides its own port. |
| `VAPID_PUBLIC_KEY` | Backend | *(Optional)* Base64url VAPID public key for Web Push. Auto-generated and stored in MongoDB if omitted. |
| `VAPID_PRIVATE_KEY` | Backend | *(Optional)* Base64url VAPID private key for Web Push. Auto-generated and stored in MongoDB if omitted. |
| `VAPID_SUBJECT` | Backend | *(Optional)* Contact URI for VAPID claims (defaults to `mailto:notifications@lanova.app`). |
| `VITE_API_URL` | Frontend | Public backend origin. Leave unset for local development, where the frontend resolves the API host automatically. |

Example values are provided in `backend/.env.example` and `frontend/.env.example`. Do not put real passwords, database URIs, or JWT secrets in either example file.

## API overview

Protected routes require `Authorization: Bearer <token>`. For request and response details, see the [backend API documentation](./backend/README.md).

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check backend and database status |
| `POST` | `/api/auth/register` | Register a user |
| `POST` | `/api/auth/login` | Sign in and receive a JWT |
| `GET` | `/api/auth/me` | Get the authenticated user's profile |
| `GET` | `/api/users` | List other registered users |
| `GET` | `/api/messages/:userId?limit=50` | Load recent conversation messages and wallpaper |
| `GET` | `/api/messages/:userId?limit=50&before=<messageId>` | Load an older history page |
| `GET` | `/api/messages/:userId?limit=all` | Load the full conversation for transcript export |
| `POST` | `/api/messages/upload` | Upload an image |
| `POST` | `/api/messages/upload-file` | Upload a general file |
| `PUT` | `/api/messages/item/:messageId` | Edit an authored message |
| `POST` | `/api/messages/item/:messageId/reactions` | Add or toggle a reaction |
| `DELETE` | `/api/messages/item/:messageId` | Convert one message into a deleted notice and clean up its media |
| `DELETE` | `/api/messages/:userId` | Clear the conversation |
| `PUT` | `/api/messages/:userId/wallpaper` | Set or replace the shared wallpaper |
| `DELETE` | `/api/messages/:userId/wallpaper` | Remove the shared wallpaper |
| `GET` | `/api/push/vapid-public-key` | Get the server VAPID public key for Web Push |
| `POST` | `/api/push/subscribe` | Save a browser/device Web Push subscription |
| `POST` | `/api/push/unsubscribe` | Remove a browser/device Web Push subscription |
| `GET` | `/api/network/info` | Read network and server information |

## Real-time events

Connect to `/ws` using the authenticated JWT. WebSocket communication handles:

- Message send acknowledgements and incoming messages
- Typing start/stop notifications
- Sent, delivered, and read receipts
- Online/offline presence updates (including foreground `presence:status`)
- Message edit, reaction, delete (tombstone), and conversation-clear updates
- Shared conversation wallpaper changes
- Current online-user snapshots and error events

The [backend API documentation](./backend/README.md) describes event payloads.

## Tests and quality checks

Backend integration tests require a MongoDB instance and the backend test server on `localhost:5000`.

```sh
cd backend
npm run test:all
```

Run an individual backend suite with `npm run test:chat`, `npm run test:network`, `npm run test:image`, `npm run test:files`, or `npm run test:gridfs`.

Frontend checks:

```sh
cd frontend
npm run lint
npm run build
```

## Project structure

```text
LANOVA/
├── backend/       # Express API, WebSocket server, MongoDB models, and tests
├── frontend/      # React/Vite application
└── README.md      # Project overview and setup guide
```
