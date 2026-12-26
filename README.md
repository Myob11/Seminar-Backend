# Seminar Backend

Seminar is a Node.js and Express chat backend for Android and browser clients.
It provides JWT-authenticated REST APIs, MySQL-backed accounts and friendships,
profile pictures, direct conversations, RSA public keys and private-key backups,
and RSA-OAEP conversation-key envelopes.

## Documentation

- [Live API documentation](https://backend.kbnet.si/api/docs)
- [Encryption protocol documentation](https://backend.kbnet.si/api/docs/encryption)

## Requirements

- Node.js 22 or newer
- npm
- MySQL
- OpenSSL or Bash password-generation support for database setup

## Installation

Install the Node.js dependencies:

```bash
npm install
```

Create the local environment file with database and JWT settings:

```bash
cp .env.example .env
chmod 600 .env
```

If `.env.example` is not available in the deployment, create `.env` with:

```text
PORT=3000
JWT_SECRET=<random-server-only-secret>
JWT_EXPIRES_IN=1h
FRONTEND_ORIGINS=https://seminar.kbnet.si,http://localhost:3001,http://127.0.0.1:3001
FIREBASE_PROJECT_ID=<firebase-project-id>

DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=seminar
DB_USER=seminar_app
DB_PASSWORD=<database-password>
```

Do not commit `.env` or share `JWT_SECRET` or `DB_PASSWORD`.
`FRONTEND_ORIGINS` is a comma-separated list of exact browser origins allowed
to call the API. Include the deployed frontend origin and any local development
origin; do not include URL paths or trailing slashes.
Provide Firebase credentials through Application Default Credentials or a
deployment-managed secret. Set `FIREBASE_PROJECT_ID` to the project that owns
the registered installations. For service-account-file credentials, set
`GOOGLE_APPLICATION_CREDENTIALS` in the backend process to the credential
file's deployment-managed path; workload identity is also supported. The
credential must be authorized for Firebase Cloud Messaging in that project.
Never store the service account key in source control or the Android
application.

Initialize or update the MySQL schema:

```bash
bash scripts/setup_mysql.sh
```

The setup script uses `IF NOT EXISTS` operations and preserves existing database
contents.
For an existing database, apply
`database/migrations/002_push_notifications.sql` before deploying the
notification-enabled backend.

## Running locally

Run the development server:

```bash
npm run dev
```

Run the server normally:

```bash
npm start
```

The server listens on `http://127.0.0.1:3000` unless `PORT` is changed.

Check the service:

```text
GET /api/health
```

## Running as a user service

Install the provided systemd user service:

```bash
mkdir -p ~/.config/systemd/user
cp seminar.service ~/.config/systemd/user/seminar.service
systemctl --user daemon-reload
systemctl --user enable --now seminar.service
```

Keep the user service running after logout:

```bash
sudo loginctl enable-linger "$USER"
```

Useful commands:

```bash
systemctl --user status seminar.service
systemctl --user restart seminar.service
journalctl --user -u seminar.service -f
```

Repository documentation sources:

- [`docs/api.md`](docs/api.md) - public API contract
- [`docs/encryption.md`](docs/encryption.md) - client cryptography protocol

The hosted API and encryption pages read the Markdown files directly.
