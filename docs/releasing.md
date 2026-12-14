# Releasing

For the maintainer. A pushed tag such as `v0.1.0` starts the release workflow
(`.github/workflows/release.yml`). It checks that the tag matches the versions, runs every job of CI, and only then
publishes `@powcket/schema`, `@powcket/sdk` and `powcket` to npm, in that order, with provenance.

Until the first two steps below are done, the workflow can't publish: the publish step fails and nothing is released.

## Once, before the first release

1. **Check that the names are free** on npm: `powcket` and the scope `@powcket`. Nobody has checked yet. If one is
   taken, rename the package before anything else, because the name appears in every `package.json`, the docs and the
   example.
2. **Give the workflow a way to publish.** Either:
   - add an npm access token that can publish these packages as the repository secret `NPM_TOKEN`
     (Settings, Secrets and variables, Actions), or
   - set up trusted publishing for each of the three packages at npmjs.com, with this repository and the workflow
     `release.yml`. Then remove the `NODE_AUTH_TOKEN` lines from the workflow, because no token is needed.
3. **Create the `@powcket` organization at npm,** and make the token's account (or the trusted publisher) a member who
   can publish, so that `--access public` can create the scoped packages.
4. **Delete the "isn't published yet" notes** in `README.md` and `docs/getting-started.md`, in the commit that goes
   with the first release. They are the lines that link to `CONTRIBUTING.md#run-it-from-a-clone`. Leave the package
   READMEs alone, and leave "Run it from a clone" in `CONTRIBUTING.md`: it is still how to work on powcket.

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
