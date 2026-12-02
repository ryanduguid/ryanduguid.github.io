# Webfont sources

The site self-hosts WOFF2 subsets of three families, each cut from the static
TTFs in its upstream repository.

| Family | Role | Upstream | Pinned revision | Licence file |
| --- | --- | --- | --- | --- |
| Besley 2.001 | Display and section headings | <https://github.com/indestructible-type/Besley> | tag `2.01`, commit `bb3cd54ca0d9b74bb9ddbabc0df380d8b100c274` | `OFL-Besley.txt` |
| Public Sans 2.001 | Navigation, body copy, controls and tables | <https://github.com/uswds/public-sans> | tag `v2.001`, commit `c7923167a592d941646f99fb7b5fba17aa7d69e1` | `OFL-PublicSans.txt` |
| Spline Sans Mono 1.004 | Rates, commands, dates, evidence labels and figures | <https://github.com/SorkinType/SplineSansMono> | commit `b167db03b7d7ae754bf7071c13415e7aeee7d073` (the repository has no tags) | `OFL-SplineSansMono.txt` |

All three are licensed under the SIL Open Font License 1.1. Each licence file is
the upstream `OFL.txt` at the pinned revision, byte for byte. None of them
declares a Reserved Font Name, so the subsets are Modified Versions that may
keep their family names. IBM Plex, which the site used until 24 September 2026,
reserves "Plex"; that is why the Plex files were never cut. Before adding
another family, check its `OFL.txt` copyright line for a reserved name.

## Rebuilding a file

Each WOFF2 file is the output of `pyftsubset` from fontTools 4.60.1 with
Brotli 1.1.0, run on the upstream TTF with the site's `unicode-range`:

```
pyftsubset <upstream>.ttf --unicodes="U+0020-007E,U+00A0,U+00A3,U+00A7,U+00A9,U+00B0,U+00B1,U+00B7,U+00D7,U+00F7,U+2013-2014,U+2018-2019,U+201C-201D,U+2026,U+2212,U+20AC" --layout-features='*' --name-IDs='*' --notdef-outline --flavor=woff2 --output-file=<file>.woff2
```

Add `--no-hinting` for the two Besley files. Besley sets only headings, where
hinting has no visible effect, and its hints push the SemiBold cut past the
25,000-byte per-file budget in `scripts/src/check_design.rs`. The command is
deterministic: rerunning it on the same inputs reproduces the hashes below.

Each face in `assets/tokens.css` declares that same range as its
`unicode-range`, and `site-tools check_design` fails when a page or script uses a
character outside it. To use a new character, rebuild the six files with the
wider range, then widen the ranges in `tokens.css` and update this table and
`scripts/design_baseline.json`.

| File | Upstream path | Upstream SHA-256 | Bytes | SHA-256 |
| --- | --- | --- | ---: | --- |
| `Besley-Regular.woff2` | `fonts/ttf/Besley-Regular.ttf` | `1d301224ee3c536421b9da3cae23a8c4f0d71d69c5fdf5dd5231cc5243c7e2d1` | 17636 | `766592738d1e1530feaffe32e16b127a03763147705a1e238fc0dbf393d5addb` |
| `Besley-SemiBold.woff2` | `fonts/ttf/Besley-SemiBold.ttf` | `c76391d8f2371b7734344e65305ebe4cc709e40df03c46097fda1daa5f0eeabe` | 18004 | `7c8b63cc6dd5bbae94c59f7dc6aed8110caa6e2de6c368555f4049e545027140` |
| `PublicSans-Regular.woff2` | `fonts/ttf/PublicSans-Regular.ttf` | `b577e9bc9887284e90aae5ad0699689ce36b5cd96207efbec68f77f8aed88379` | 16028 | `8e9c54ed4b70ce1bf3bcd2302e58b78b8ffa46dcaa4526f9c07fdd4151f81e4f` |
| `PublicSans-Italic.woff2` | `fonts/ttf/PublicSans-Italic.ttf` | `d77f79eca3f513e0b883ddbd293a3d2bb8fd35453ff74aff4afc6a6a1c6ce8f1` | 16760 | `35643be3a9f2bf32ec69b52bb453e2339ed0a8bcfccb7a806b47b73afc52698a` |
| `PublicSans-SemiBold.woff2` | `fonts/ttf/PublicSans-SemiBold.ttf` | `9f537d607dc78450841dc31c401e3c4ba7a0ba7217e8b34c1be684a983806399` | 16048 | `e297e3234789dc783dbf3a496715d703c41c850770ddba9db3d753340e1c632a` |
| `SplineSansMono-Regular.woff2` | `fonts/ttf/SplineSansMono-Regular.ttf` | `79384820b543bd4f52dff46c2da4ddca4bb5131ee3bcba4a6d17a5609351a098` | 18748 | `b23b8dc9dda0bd31ba14e8d3486bbc1f242e4ef186f87eeaeef84270fabcfe01` |
