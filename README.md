# FurEver Home

FurEver Home is a classroom database project for browsing shelter animals,
tracking adoption applications, and recording completed adoptions. This
version uses React, Express, and SQLite.

## Run locally

Use Node.js 24 and pnpm 11. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The server initializes its
SQLite database from the six CSV files in `seed/` on the first run. A Gemini
API key is unnecessary.

## Try the classroom workflow

1. Browse animals and filter by species, shelter, breed, or sex.
2. Sign in as `adopter001@example.invalid` to submit or review applications.
3. Use the Staff Access demo tab to approve an application and reserve the animal.
4. Record a completed adoption with a date no later than today in Taiwan, or
   cancel the approval to release the reservation and close the application.

The Database & SQL tab shows the schema, table counts, and example queries.
The MySQL schema and query files in `database/` are course references.

## Build the classroom version

```sh
pnpm lint
pnpm build
```

Set `NODE_ENV=production` before running `pnpm start` to serve the built
frontend. On Windows with Cloudflared installed, run `./Start-Classroom.ps1`
for a temporary HTTPS link and `./Start-Classroom.ps1 -Stop` to stop it.

## Data source

Shelter and animal records come from
[Taiwan's Ministry of Agriculture Animal Adoption Open Data (EIR065)](https://data.moa.gov.tw/open_detail.aspx?id=QcbUEzN6E6DL).
Adopters, applications, completed adoptions, and medical records are synthetic
classroom data. Some animals are marked adopted in the seed to support the demo.
