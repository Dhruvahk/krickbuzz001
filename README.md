# Krickbuzz Workspace

This workspace contains two applications:

- `krikbuzz-live/` - the live cricket match centre currently running on port 4000
- `backend/` and `frontend/` - the separate student placement portal project

## Run Krikbuzz Live

```bash
cd krikbuzz-live/backend
npm install
npm start
```

Open **http://localhost:4000**.

The backend serves the REST and WebSocket APIs and the built React frontend. It uses SQLite, supports Redis Pub/Sub, and starts the demo match simulator by default.

### Frontend development server

```bash
cd krikbuzz-live/frontend
npm install
npm run dev
```

The Vite development server runs at **http://localhost:5173**.

## Features

- Live score and ball-by-ball updates
- Gap-free WebSocket reconnect replay
- Match predictions and leaderboard
- Moderated fan chat
- Grounded AI match answers
- Admin match simulation
- Mobile-first PWA interface
- Wicket notifications and offline scorecard caching

## Default admin account

- Email: `admin@krikbuzz.live`
- Password: `Admin@12345`

## Tests

```bash
cd krikbuzz-live/backend
npm test
npm run test:load
```
