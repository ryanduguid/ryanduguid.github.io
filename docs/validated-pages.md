# Publish the validated Pages artifact

The Pages workflow publishes the Jekyll tree that main's own `tools` job builds,
without a restored Rust or gem cache. It does so in one of 2 ways:

- Early: `tested-tree` proves that a pull request run tested the same tree, and
  `deploy-tested` publishes whilst main repeats every check.
- Otherwise: `publication` and `deploy` publish after `checks-gates` passes. They run
  when `deploy-tested` fails or is skipped, and are skipped when it succeeds.

Both deploy jobs share the same steps, which recheck main and the external results after
admission to `github-pages`. Deployment is serialised across both, and only they
hold Pages and identity-token write permissions. PR, scheduled and manual runs
cannot publish. The artifact is named by the source SHA alone, so rerunning only a
failed deploy finds it; a rerun of the `tools` job replaces it.

`site-tools check_tested_tree` reads the proof from GitHub's records. All of these must hold:

- exactly 1 pull request has main's commit as its merge commit, and it was merged
  into main from this repository;
- the latest `checks.yml` pull request run for its head succeeded, and its title
  names that pull request, main and the commit it tested;
- that run still has its `served-site` artifact, which is kept for 7 days and
  uploaded only when the browser and Lighthouse checks run;
- the tested commit has the pull request's head as its second parent and the same
  tree as main's commit.

Any other answer, including an API error, prints `tested=false`. The job still passes, a
notice on the run gives the reason, and the site is published after main's checks.
A pull request that changes only documentation always takes this path, because its
run skips the browser and Lighthouse checks.
`deploy` is skipped after an early publication, so a tool that waits for a release
should read the SHA in `/.well-known/deployment.json`, not that job's result.

Deployment is held while `PAGES_VALIDATED_DEPLOYMENT` is absent or false. The
`CodeQL` results check from app 57789 exists only on pull requests, and one from
a pull request whose head is a main commit would attach to that commit, so
`site-tools check_publication` does not read it. It needs CodeQL default setup's
`dynamic/github-code-scanning/codeql` run for the exact main commit from this
repository to succeed. Each `Analyze (<language>)` job in that run's latest
attempt must have its own upload of the commit in category
`/language:<language>`, made whilst it ran, and code scanning must report that
upload processed. Each upload of the commit in a job's category made whilst that
job ran, counting the second it started, has its SARIF results checked, because a
later upload in the same category replaces an earlier one's alerts. A result at
GitHub's default failure threshold for that check (error level, or a security
severity of 7.0 or more, which is high or critical) refuses publication, as does
any open CodeQL alert on main at that threshold, however old; 2 reads of the open
alerts must agree. A repository setting that changes the threshold is not read.
It also refuses a failed analysis or unreadable results, and waits while the
analysis runs, its uploads are processed or the alerts settle. Only
the main-only `publication` job and the 2 deploy jobs read the alerts with
`security-events: read`, so pull request code never gets that permission.

## Activation and hosted checks

After publication approval, verify the exact main result identity, the trusted
attribution audit job, token permissions and the `github-pages` branch rule.
Publish this workflow before switching Pages from legacy branch builds to
Actions. Disable the legacy path before enabling `PAGES_VALIDATED_DEPLOYMENT`;
two active publishers would bypass the ordering contract. Use 'Re-run all jobs'
on a push of the current main SHA after enabling it.

Verify successful publication, a failed mandatory dependency, a cancelled
validation run, delayed external results, missing results and a run delayed
until main advances. Confirm that each browser and Lighthouse shard remains
mandatory, and that a new non-exempt job omitted from the aggregate fails.
The aggregate exempts the jobs that publish and run only on main pushes (`tested-tree`,
`deploy-tested`, `publication` and `deploy`), the scheduled fuzzing and cross-browser
jobs, the Codecov upload and `report-failure`.

The `tools` job minifies the tree's JavaScript and CSS with `site-tools minify_site`
and packages it; the browser and Lighthouse jobs test the same minified
files through `serve_site`. The package retains `.well-known`, which the native Pages upload action excludes.
Its deployment metadata supplies the published SHA for the smoke check. The
deploy job downloads and extracts that exact artifact, verifies its metadata and
page files before publication, and uses the extracted tree for the delivery
comparison. The deploy action reads artifacts from the same workflow run.
Verify the archive contents and production checker in a hosted run.

Main can change after the last API read. Serial deployment prevents an older
admitted run overwriting a newer deployment through this workflow, but the API
read and Pages write are not atomic. A failed smoke check reports a failure
after publication; it does not roll back automatically. Nor does a check of main
that fails after an early publication: `report-failure` opens or updates an issue
instead, unless main has moved, when the newer run reports.

## Recovery

If an external check fails or remains missing, repair it and rerun the original
push with 'Re-run all jobs' while its SHA remains main. The guard requires all
CodeQL results to succeed; qualify the provider's rerun behaviour before activation,
because a retained failed result can still block publication. When main has advanced, validate the new main
commit instead. Do not force an old artifact through the freshness guard.

For a content regression, or a check that fails after an early publication, repair
or revert it through a reviewed PR. The new main commit
must pass the same validation and publication gates. Preserve the last successful
run, artifact identity and source SHA in the incident record. Changes to Pages
settings or emergency publication outside this workflow need separate approval.
