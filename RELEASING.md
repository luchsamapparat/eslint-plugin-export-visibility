# Releasing

1. Update the package and lockfile versions together:

   ```sh
   npm version <version> --no-git-tag-version
   ```

   This updates the version files without creating a commit or tag before the changes reach `main`.

2. Commit and merge to `main`; wait for both CI jobs, including the compatibility matrix, to pass.
3. Publish a GitHub Release at that commit with tag `v<version>`. Mark it as a prerelease if the version has a prerelease suffix.
4. Wait for the Publish workflow to succeed. It validates the release tag, package and lockfile versions, and prerelease status; runs formatting, lint, type checks, and tests; packs the package using its existing `prepack` clean/build hook; and publishes the tarball to npm.
5. Verify the version and dist-tag:

   ```sh
   npm view eslint-plugin-export-visibility version dist-tags --prefer-online
   ```

Stable releases use `latest`; prereleases use `next`. Publishing a GitHub Release triggers publication; pushing a commit or tag alone does not.

If publishing fails, correct the causes and rerun the failed workflow only after confirming that the version has not already been published.
