# ABN and ACN calculator mutations

2026-12-13 UTC · [Commit a420e32e9d68d35da8c5231423c312fb8f4db566](https://github.com/ryanduguid/ryanduguid.github.io/commit/a420e32e9d68d35da8c5231423c312fb8f4db566)

**4/4** named changes caught in assets/abn-acn-check.mjs.
The calculator suite checked 1851 changes. Only the ABN and ACN cases count here.

- ABN with a first digit of 0 passes · caught
- ABN passes on a remainder of 1 · caught
- ACN check digit of 10 not set to 0 · caught
- ABN or ACN with hyphens removed · caught

Run the manual mutation workflow on the default branch to refresh this report.

### Reproduce the checks

~~~sh
cargo build --locked --manifest-path scripts/Cargo.toml --bin site-tools
scripts/target/debug/site-tools mutation_check
~~~

## Updates

This is the last verified result for the scope above. To refresh it, run the manual mutation workflow on the default branch, check the evidence and submit the report and badge together for review. A failed run leaves the last verified result in place.
