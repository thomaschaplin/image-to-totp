# Releasing

Releases are published to npm by [`.github/workflows/release.yml`](../.github/workflows/release.yml)
using **npm Trusted Publishing**. npm trusts this repository's workflow directly, through
OpenID Connect (OIDC), so no npm token is stored in GitHub, and none can leak. Every release
gets a [provenance statement](https://docs.npmjs.com/generating-provenance-statements)
automatically. That statement proves the package was built from this repository by this
workflow, and npmjs.com shows it as a checkmark.

## One-time setup

### 1. Create the GitHub environment (approval gate)

The publish job runs in a GitHub environment called `npm`. Adding a required reviewer means
nothing reaches npm until you approve the run.

1. In GitHub, go to **Settings → Environments → New environment**, name it `npm`, and click **Configure environment**.
2. Tick **Required reviewers** and add yourself.
3. Under **Deployment branches and tags**, choose **Selected branches and tags**, then add a rule for tags matching `v*`.

### 2. Add the trusted publisher on npm

1. Sign in to [npmjs.com](https://www.npmjs.com) and open
   **@thomaschaplin/image-to-totp → Settings → Trusted publishing**.
2. Under **Select your publisher**, click **GitHub Actions**, and fill in the following.
   Every field is case-sensitive.

   | Field                | Value                                           |
   | -------------------- | ----------------------------------------------- |
   | Organization or user | `thomaschaplin`                                 |
   | Repository           | `image-to-totp`                                 |
   | Workflow filename    | `release.yml` (the filename only, not the path) |
   | Environment name     | `npm`                                           |
   | Allowed actions      | tick **npm publish**                            |

3. Save. npm does not check the settings when you save; a mistake only shows up as an
   error when you publish. You can't edit a trusted publisher later. To change one, delete
   it and add it again.

> ⏱️ **Do the first real publish within 2 days** of adding the trusted publisher, or it
> expires. Set it up when you're ready to release.

### 3. Lock down publishing (after the first successful release)

1. Go to **@thomaschaplin/image-to-totp → Settings → Publishing access**, select
   **Require two-factor authentication and disallow tokens**, and click
   **Update Package Settings**. Trusted publishing keeps working, while stolen or leaked
   tokens can no longer publish.
2. Go to **npmjs.com → Access Tokens** and revoke any old automation or publish tokens.
3. If the repository has an `NPM_TOKEN` secret from earlier setups, delete it in
   **Settings → Secrets and variables → Actions**.

## Cutting a release

1. Make sure CI is green on `master`.
2. In `CHANGELOG.md`, replace `Unreleased` with today's date.
3. Bump the version and tag it:

   ```sh
   npm version 3.0.0     # or: npm version patch | minor | major
   git push --follow-tags
   ```
4. On GitHub, go to **Releases → Draft a new release**, choose the tag (`v3.0.0`), paste
   the changelog section into the description, and click **Publish release**.
5. Approve the `npm` environment deployment when GitHub asks.
6. The workflow then checks that the tag matches `package.json`, runs every check again
   (lint, typecheck, tests with coverage, build, package checks, smoke test), and
   publishes. Versions with a hyphen, such as `3.1.0-beta.1`, are published under the
   `next` dist-tag; all others under `latest`.

### Dry run

Push the release tag first (step 3 above). Then go to **Actions → Release → Run workflow**,
set **Use workflow from** to **Tags → `vX.Y.Z`**, leave **Dry run** ticked, and approve the
`npm` environment when GitHub asks. It runs every check and `npm publish --dry-run`, so you
can see exactly what would be published without publishing anything.

A dry run has to start from a tag: the `npm` environment only accepts deployments from `v*`
tags, and it rejects a run started from `master` before any step runs.

Pushing a tag publishes nothing; only publishing the GitHub Release does. If a dry run finds
a problem, fix it on `master`, then move the tag to the fixed commit before releasing:

```sh
git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z     # delete it locally and on GitHub
git pull && git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z
```

## Troubleshooting

| Error                                               | Cause                                                                                                                                                                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `404 Not Found` or `ENEEDAUTH` on publish           | The trusted publisher settings don't match the workflow (check the case, the `.yml` extension, and that the environment is `npm`), the publisher expired before its first use, or **npm publish** isn't ticked under Allowed actions |
| `Unable to authenticate` / OIDC errors              | The job needs `id-token: write` (already set), and npm 11.5.1 or later (the workflow upgrades npm)                                                                                                                                   |
| Provenance error mentioning the repository          | `repository.url` in `package.json` must match this GitHub repository exactly                                                                                                                                                         |
| `Release tag … does not match package.json version` | The tag must be `v` plus the `package.json` version, e.g. `v3.0.0`                                                                                                                                                                   |
| The job waits for approval                          | That's the `npm` environment's required reviewer. Approve it in the run                                                                                                                                                              |

Trusted publishing works only on GitHub-hosted runners, which this workflow uses.
