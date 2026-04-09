# FitSync

FitSync is a full-stack fitness platform that combines gym discovery, memberships, trainer workflows, seller operations, and a small marketplace into one application. The repository contains an Express + MongoDB API in `src/` and a React + Vite frontend in `client/`.

## What The Project Does

FitSync supports multiple account types in the same product:

- `trainee` users can browse gyms, join memberships, track progress, view diet and order history, and shop in the marketplace.
- `trainer` users can manage trainees, publish updates, and work through trainer-facing dashboard tools.
- `gym-owner` users can create and manage gyms, handle roster and analytics views, and pay for listing or sponsorship flows.
- `seller` users can manage marketplace inventory and fulfill orders.
- `admin` users get oversight across users, gyms, memberships, revenue, marketplace activity, reviews, subscriptions, and trainer assignments.
- `user` exists as a customer-facing role used in parts of the marketplace flow.

In practice, the app behaves like a combined gym management system, trainer dashboard, marketplace backend, and admin control panel.

## Core Features

- JWT authentication with refresh-token cookie support
- Role-based route protection across API and dashboard areas
- Gym discovery, gym detail pages, reviews, impressions, and trainer listings
- Membership flows for trainees and trainer-access memberships
- Marketplace catalogue, product detail pages, recommendations, reviews, returns, and seller tools
- Seller order management with delivery status progression and payout tracking
- Owner monetisation flows for gym creation, listing subscriptions, and sponsorships
- Stripe-backed payment flows plus marketplace UPI and COD handling
- Notification and analytics services for dashboards and lifecycle events
- OpenAPI generation and Swagger UI built into the API server

## Tech Stack

Backend:

- Node.js
- Express
- MongoDB with Mongoose
- JWT auth
- Stripe
- Multer for uploads
- Cloudinary integration with local-file fallback
- Jest and Supertest for backend tests

Frontend:

- React 18
- Vite
- React Router
- Redux Toolkit and RTK Query
- React Hook Form
- Recharts

## Project Structure

```text
fitsync/
  src/
    api/
      controllers/
      routes/
    db/
    middlewares/
    models/
    services/
    utils/
    app.js
    index.js
  client/
    src/
      app/
      features/
      layouts/
      pages/
      routes/
      services/
      ui/
  __tests__/
```

Key locations:

- `src/api/routes` defines the HTTP surface area
- `src/api/controllers` contains business logic
- `src/models` contains MongoDB schemas
- `src/services` holds cross-cutting services such as notifications and settings
- `client/src/pages` contains public pages and dashboard screens
- `client/src/services` contains API integrations used by the frontend
- `__tests__` contains API smoke and payment tests

## Main API Areas

The backend mounts these route groups under `/api`:

- `/api/auth`
- `/api/gyms`
- `/api/dashboards`
- `/api/trainer`
- `/api/admin`
- `/api/owner`
- `/api/marketplace`
- `/api/notifications`
- `/api/users`
- `/api/contact`
- `/api/payments`

Useful built-in endpoints:

- Swagger UI: `http://localhost:4000/api/docs`
- Raw OpenAPI spec: `http://localhost:4000/api/docs.json`
- Health check: `http://localhost:4000/api/system/health`

## Frontend Areas

The React app includes:

- public pages for landing, about, contact, privacy, and terms
- gym explorer and gym detail pages
- marketplace catalogue, cart, checkout, and product detail pages
- profile and auth flows
- dashboards for trainee, trainer, gym owner, seller, and admin users

## Local Development

### Prerequisites

- Node.js 18+
- npm
- a running MongoDB instance

### Install Dependencies

From the repository root:

```bash
npm install
npm --prefix client install
```

### Server Environment

Create a root `.env` file. At minimum, configure:

```env
PORT=4000
MONGODB_URI=mongodb://localhost:27017/fitsync
CORS_ORIGIN=http://localhost:5173,http://localhost:4000
JWT_SECRET=replace-me
REFRESH_TOKEN_SECRET=replace-me
CLIENT_BASE_URL=http://localhost:5173
```

Payment and checkout features use additional variables when enabled:

```env
STRIPE_PUBLISHABLE_KEY=pk_test_dummy
STRIPE_SECRET_KEY=sk_test_dummy
STRIPE_WEBHOOK_SECRET=whsec_dummy

UPI_DUMMY_MODE=true
DEMO_UPI_ID=fitsync.demo@upi
DEMO_UPI_NAME=FitSync Demo

COD_MAX_ORDER_AMOUNT=2500
COD_ALLOWED_PINCODES=560001,110001,400001
COD_FEE=49
COD_CONFIRMATION_MINUTES=30
COD_AUTO_CANCEL_ENABLED=true
COD_AUTO_CANCEL_INTERVAL_MS=60000
```

Uploads can use Cloudinary, but the app falls back to local storage when Cloudinary is not configured:

```env
CLOUDINARY_URL=
# or:
# CLOUDINARY_CLOUD_NAME=
# CLOUDINARY_API_KEY=
# CLOUDINARY_API_SECRET=
```

### Client Environment

Create `client/.env` from `client/.env.example`:

```env
VITE_API_BASE_URL=/api
VITE_PROXY_TARGET=http://localhost:4000
```

### Run The App

Start the API server:

```bash
npm run dev
```

Start the frontend in a second terminal:

```bash
npm run client:dev
```

Default local URLs:

- API: `http://localhost:4000`
- frontend: `http://localhost:5173`

## Available Scripts

Root scripts:

- `npm run dev` - start the API with nodemon
- `npm start` - start the API with Node
- `npm test` - run backend tests
- `npm run client:dev` - start the Vite frontend
- `npm run client:build` - build the frontend
- `npm run client:preview` - preview the built frontend
- `npm run seed:analytics` - run the admin analytics seed script

## Admin Bootstrap

To create a default admin account:

```bash
node src/scripts/createAdminUser.js
```

There is also a helper shell script:

```bash
./create-admin.sh
```

The script prints the seeded admin credentials after creation.

## Payment Notes

FitSync includes several payment flows:

- Stripe Checkout for gym-owner monetisation flows
- membership checkout for trainees and trainers
- marketplace checkout session and payment-intent flows
- marketplace UPI session generation and manual confirmation
- COD orders with a confirmation window and automatic cancellation sweep

On server startup, the API can run a periodic job that cancels unconfirmed COD orders based on:

- `COD_AUTO_CANCEL_ENABLED`
- `COD_AUTO_CANCEL_INTERVAL_MS`

## Development Notes

- API docs are generated in-process from `src/docs/openapi.js`
- uploaded files are served from `/uploads`
- request logging writes to `src/logs/access.log` at runtime
- the frontend proxies `/api` requests to the backend during local development

## Summary

This repository is best understood as a multi-role fitness operations platform: part gym SaaS, part trainer workspace, part marketplace, and part admin console. If you are onboarding to the codebase, start with `src/api/routes/index.js` for the backend surface area and `client/src/routes/AppRouter.jsx` for the frontend entry points.
