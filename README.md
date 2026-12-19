<img src="apps/web/public/logo.png" alt="" width="128" align="right">

# CATS

> CATS has taken all your bookmarks. You have no chance to survive, make your time.

**CATS** (Collected Articles, Tabs & Sites) is a lightweight, self-hosted bookmarking app with a
modern layout. Save a link from the app, with a bookmarklet, or through a drop link that works
without signing in (for computers where your password manager isn't at hand); CATS fetches the
page's title, description and preview, and you tag, categorize and search your bookmarks.

Why another one: the alternatives are either heavy (Karakeep brings a headless browser, a search
engine and AI tagging) or not self-hosted (Raindrop.io). CATS is one container plus PostgreSQL.
It is private by default and can be shared with a household or a small team through collections
with roles and invitations. More in [docs/vision.md](docs/vision.md).

**Status:** planned work and bugs live as work items in Leeroy (the app's area, see `CLAUDE.md`);
how we work: [development.md](docs/development.md#workflow).

## Quick start (Docker)

Images are published to `ghcr.io/crittercorp-hq/cats-bookmarking`: `latest` (stable releases), `beta`,
`edge` (every commit on `main`). Pick the channel on the System page. Every image is signed by CI
(Sigstore), and the updater only installs signed ones.

```sh
cp .env.example .env    # set APP_URL, APP_SECRET and POSTGRES_PASSWORD
docker compose up -d
open http://localhost:3000
./update.sh             # later: back up, pull the newest image, restart
```

Details: [docs/operations/deployment.md](docs/operations/deployment.md).

## Development

```sh
corepack enable          # uses the pnpm version pinned in package.json
pnpm install
pnpm demo                # complete instance with demo data, no Docker
```

More in [docs/development.md](docs/development.md).

## Documentation

Everything lives in [`docs/`](docs/README.md): vision and requirements, architecture, platform,
operations, and architecture decision records.

## License

[GNU Affero General Public License v3.0 or later](LICENSE): use, change and run it, also
commercially; whoever runs a modified version for others offers them its source. Contributions are
accepted under the same license. Why: [ADR 0033](docs/adr/0033-license-agpl.md).
