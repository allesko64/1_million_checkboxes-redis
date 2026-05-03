**Project Overview**

- **Description:** A lightweight real-time app that demonstrates scalable WebSocket interactions backed by Redis. The server serves a minimal frontend (`public/index.html`) and uses `index.js` and `redis-connection.js` to manage connections, pub/sub, and rate limiting.


YouTube video walkthrough: https://youtu.be/6IhFBaLAbgU


**Tech Stack**

- **Runtime:** Node.js
- **Server:** Express (`express`)
- **WebSockets:** `socket.io`
- **Redis client:** `ioredis` (used for pub/sub and rate limiting)
- **Env management:** `dotenv`
- **Auth helpers:** `@clerk/*` packages are present as dependencies (optional integration)

**Features Implemented**

- **Real-time WebSocket messaging:** Clients connect and exchange events via `socket.io`.
- **Redis-backed pub/sub:** Messages can be broadcast and synchronized across multiple server instances using Redis.
- **Rate limiting:** Basic rate-limiting logic is implemented using Redis counters (per-IP or per-user) to prevent abuse.
- **Minimal auth integration:** Project includes Clerk-related packages for easy auth integration; the README explains a typical auth flow below.

**How to Run Locally**

1. Install dependencies (the repo uses `pnpm` by default):

```bash
pnpm install
```

2. Copy environment variables into a `.env` file (example below).

3. Start the app in development (watches `index.js`):

```bash
pnpm run dev
# or with node if you prefer
node --watch index.js
```

4. Open your browser to `http://localhost:3000` (or the `PORT` you configured) to view `public/index.html`.

**Environment Variables Required**

- **`PORT`**: Port the server listens on (default 3000).
- **`REDIS_HOST` / `REDIS_PORT`**: Redis host and port (or provide a full `REDIS_URL`).
- **`REDIS_PASSWORD`**: If your Redis instance is password-protected.
- **`SESSION_SECRET`** or **`JWT_SECRET`**: Secret for signing sessions/JWTs if you implement auth.
- **`RATE_LIMIT_WINDOW`**: Rate-limit window in seconds (e.g., 60).
- **`RATE_LIMIT_MAX`**: Max number of allowed events per window (e.g., 30).

Example `.env`:

```env
PORT=3000
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
REDIS_PASSWORD=
SESSION_SECRET=replace_with_a_secret
RATE_LIMIT_WINDOW=60
RATE_LIMIT_MAX=30
```

**Redis Setup Instructions**

- Quick (Docker):

```bash
docker run -d --name redis -p 6379:6379 redis:7-alpine
```

- Or use the project's `docker-compose.yml` (if it defines a `redis` service) with:

```bash
docker-compose up -d
```

- Verify connectivity locally:

```bash
redis-cli -h 127.0.0.1 -p 6379 ping
# should reply: PONG
```

**Auth Flow Explanation (How it typically fits here)**

- 1. Client authenticates via your chosen provider (e.g., Clerk, OAuth, or JWT-based login).
- 2. Server verifies the auth token (session cookie or JWT) on HTTP requests and on the WebSocket handshake (upgrade).
- 3. After validation the server attaches the user identity to the socket (e.g., `socket.user = { id, email }`).
- 4. User identity is used for authorization (which channels they can join) and for per-user rate limiting.

Notes: this repo includes `@clerk/*` packages as dependencies. If you enable Clerk, follow Clerk docs to wire the middleware in `index.js` and validate tokens on socket connection.

**WebSocket Flow Explanation**

- 1. The browser loads `public/index.html` and opens a `socket.io` connection to the server.
- 2. During the socket handshake, the server can validate an auth token (if present).
- 3. On connection the server subscribes the socket to one or more channels/rooms.
- 4. When a socket emits an event, the server can publish that event to Redis so other server instances receive it via a Redis subscriber and re-broadcast to connected sockets.
- 5. Redis pub/sub ensures messages are propagated across horizontally scaled nodes.

Typical sequence diagram:

- Client -> Server: WebSocket connect (+ auth token)
- Server -> Redis (publish): message
- Redis -> Server instances (subscribe): message
- Server -> Connected Clients: broadcast message

**Rate Limiting Logic Explanation**

- Purpose: prevent event spamming from a single IP or user.
- Technique used: Redis counters with time windows (sliding or fixed window). For example:
  - Increment a Redis key like `rate:{userId}:{windowStart}` on each event.
  - If the counter exceeds `RATE_LIMIT_MAX` within `RATE_LIMIT_WINDOW` seconds, reject or delay the event.

- Example pseudo-logic:

```js
// on incoming event
const key = `rate:${userId}:${Math.floor(Date.now()/ (RATE_LIMIT_WINDOW*1000))}`;
const count = await redis.incr(key);
if (count === 1) await redis.expire(key, RATE_LIMIT_WINDOW);
if (count > RATE_LIMIT_MAX) {
  // deny event, optionally emit 'rate_limited' to client
}
```

- Redis is used because it provides atomic increment and expiry across processes.

**Where to Look in This Repo**

- Server entry: `index.js`
- Redis helper: `redis-connection.js`
- Frontend: `public/index.html`
