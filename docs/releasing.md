# Releasing

For the maintainer. A pushed tag such as `v0.1.0` starts the release workflow
(`.github/workflows/release.yml`). It checks that the tag matches the versions, runs every job of CI, and only then
publishes `@powcket/schema`, `@powcket/sdk` and `powcket` to npm, in that order, with provenance.

The workflow publishes through npm's trusted publishing: npm trusts `release.yml` in this repository for each package,
so no token is stored anywhere. A package that hasn't been set up this way fails its publish step.

## The first release (done once, by hand)

npm only lets a trusted publisher be added to a package that already exists, so version 0.1.0 goes out from the
maintainer's machine:

1. The `@powcket` organization exists at npm, and the publishing account has two-factor authentication on. Log in with
   `npm login`.
2. In `CHANGELOG.md`, `## 0.1.0 (not released yet)` gets the day's date, such as `## 0.1.0 (2026-12-16)`. Commit that
   and wait for CI on `main` to pass.
3. From that commit, after `pnpm check`:

   ```
   node scripts/pack.ts /tmp/tarballs
   npm publish /tmp/tarballs/powcket-schema-*.tgz --access public
   npm publish /tmp/tarballs/powcket-sdk-*.tgz --access public
   npm publish /tmp/tarballs/powcket-[0-9]*.tgz --access public
   ```

4. Tag that commit `v0.1.0` and push the tag. Its Release run then fails at the publish step, because the version is
   already on npm. That's expected for this one tag.
5. For each of the three packages, on its npm page: Settings, Trusted Publisher, GitHub Actions, with the repository
   `codeen15/powcket` and the workflow `release.yml`.

From then on, every release goes through the steps below.

## Each release

1. **Bump all three versions together,** in `packages/schema/package.json`, `packages/sdk/package.json` and
   `packages/server/package.json`. They always share one version. Run `pnpm install` if that changes the lockfile.
2. **Update `CHANGELOG.md`:** add the version with its date above the previous one, one line per change.
3. **Check locally:** `node scripts/check-version.ts v<version>` and `pnpm check`.
4. **Commit and merge** to `main`, and wait for CI there to pass.
5. **Tag and push the tag:**

   ```
   git tag v<version>
   git push origin v<version>
   ```

6. **Watch the Release run** under Actions. If `version` fails, the tag doesn't match the packages: delete it
   (`git push --delete origin v<version>` and `git tag -d v<version>`), fix the versions, and tag again.

## If a publish fails halfway

The packages go out one after another. If the first succeeds and a later one fails, the first is already on npm, and
npm doesn't allow publishing a version twice. Fix the cause, bump all three versions to the next one, and release
again. Don't unpublish: others may already depend on it.

The tag of the version that never fully shipped can stay, as a record of what was tried, or you can delete it locally
and on the remote with the commands from step 6 above.
