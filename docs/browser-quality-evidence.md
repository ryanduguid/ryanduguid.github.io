# Browser quality evidence

> Historical record. File names and commands refer to the reviewed revision.
> For current checks, see [Contributing](../CONTRIBUTING.md).

Hands-on review completed on 28 August 2026. The refined visual baselines and
automated gates were inspected and rerun on 31 August 2026. This record
supplements the repeatable Playwright and Lighthouse checks. It is evidence of
the checks described below, not a claim of WCAG conformance.

## Runs at a glance

Each row is one dated run. Later rows do not rerun earlier ones: the Lighthouse
medians below are the 28 August figures, and the layout details in the August
sections describe that build. Where a later row contradicts an earlier section,
the later row is current.

| Date | Build | What ran | Result |
| --- | --- | --- | --- |
| 28 August 2026 | refinement release | Hands-on keyboard, 200% zoom and forced-colours review; 3-pass Lighthouse medians for 4 routes; the design preflight | Recorded in the sections below; Lighthouse performance 0.98 on each route |
| 31 August 2026 | refined baselines | Visual baselines inspected and the automated gates rerun | Passed |
| 10 September 2026 | proof capture | Coal LSL proof rendered at 2 sizes under `playwright.capture.config.mjs` | Both renders within the 80,000-byte limit; see Limits |
| 23 September 2026 | main | `npm run test:browser` counted | 250 tests over 2 projects, 11 project-specific skips |
| 24 September 2026 | PR 266 | Typefaces switched to Besley, Public Sans and Spline Sans Mono; homepage and calculator baselines re-rendered | Passed |
| 27 September 2026 | main 6007bfe plus this change | `npm run test:browser`, mobile and desktop Chromium, Playwright 1.63.0 | 329 passed, 13 skipped, 0 failed |
| 27 September 2026 | main 6007bfe plus this change | `npm run test:browser:webkit`, mobile WebKit 26.6 (Playwright build 2359) as iPhone 13, every spec; the 4 desktop-only checks skip as in mobile Chromium and the 2 screenshot comparisons skip off Chromium | 157 passed, 6 skipped, 8 failed; the 8 tests are named below |
| 27 September 2026 | main 3e6a08a plus the WebKit fixes | `npm run test:browser:webkit` again after the print, date-field and Tab-order fixes below; `npm run test:browser` unchanged at 329 passed | 161 passed, 6 skipped, 4 failed; the 4 tests are named below |
| 27 September 2026 | main 419f1ad plus the phone first-screen change | `npm run test:browser` and `npm run test:browser:webkit` after the 664 px first-screen budget: the Coal LSL method list moved below the result, the Payday facts moved below the decision, a shorter business-use lead, tighter phone spacing above the working control and topic headings without the Accounting questions prefix | Chromium 329 passed, 13 skipped, 0 failed; WebKit 164 passed, 6 skipped, 1 failed; the one test still failing is named below |
| 29 September 2026 | loan rounding change | Node 24.21.0, Playwright 1.63.0; `npm run test:browser -- --workers=2`, including large-principal rounding and maximum-term loan submissions | 347 passed, 15 skipped, 0 failed |
| 29 September 2026 | loan rounding change | `npm run test:browser:webkit -- --workers=2`, every spec; both new loan cases passed | 173 passed, 7 skipped, 1 failed: `calculator load failure explains recovery and reload retries the module`, matching the remaining failure documented below |
| 5 October 2026 | main 59a489a plus calculator recovery repair and local Windows worker setting | `npm run test:browser` and `npm run test:browser:webkit`, every spec, Windows; recovery covers either required module failing, repeated failure, retained inputs and focus | Chromium 387 passed, 19 skipped; WebKit 192 passed, 11 skipped; zero failures in both |

Since the 24 September build the mobile primary navigation wraps to 2 rows at
390 CSS pixels instead of scrolling as one row, and the full-page homepage
baselines are 1440 by 3815 and 390 by 5211 pixels, so the row and height
descriptions in the August sections are historical.

### WebKit differences, 27 and 29 September and 5 October 2026

The first full WebKit pass reported 8 failing tests. Three causes were fixed the
same day. The print styles expose closed disclosures through `::details-content`,
which WebKit accepts but does not apply, so `assets/print-disclosures.mjs` now
opens the fixed proof and the extra accounting tasks for print media and closes
them afterwards. Playwright's Windows WebKit build has no date input (the control
reports type `text`), so `assets/field-errors.mjs` now range-checks an ISO date
against its `min` and `max` attributes, which also serves any browser without
date inputs. The 320 px navigation test's Tab traversal is a Chromium check,
because WebKit, like Safari, leaves links out of the Tab order by default.

The phone first-screen budget is now a fixed 664 CSS pixels, taken from the
iPhone 13 emulation used on 27 September 2026, for every calculator, the Coal
LSL example button and the Payday decision line (`tests/browser/project-kind.mjs`,
`firstScreen`). The third pass and the 29 September rerun left the reload
failure below. It was resolved on 5 October. Physical Safari remains untested.

1. Calculator load recovery: resolved on 5 October 2026. The original
   `calculator load failure explains recovery and reload retries the module`
   test reproduced a disabled form after reload. Direct imports could load the
   calculator module, but the page had not initialised its form. Recovery now
   uses a Retry loading calculators button to request both required modules
   through fresh URLs, enable the form and return focus without clearing inputs.
   The regression tests cover either module failing, another failed retry and
   successful calculation after recovery. Both complete browser suites pass.
   On 24 December 2026 a retry in WebKit still failed after a shared module such
   as `money.mjs` was lost, because WebKit keeps a failed dependency. A retry now
   imports each dependency by its own URL first.
2. First-screen budgets: resolved. The 9 calculators, the Coal LSL example
   button, the Payday decision line and the first question of all 10 topic
   pages end inside 664 pixels at 390 pixels wide in both browsers. The topic
   headings dropped their "Accounting questions:" prefix (the hub page and
   each page title keep the phrase; the breadcrumb leaf follows the heading),
   which took the longest headings from 4 lines to 1 or 2.

## Test environment

- Windows 11 and Google Chrome 152.0.0.0 for the hands-on review.
- Playwright 1.62.1 with Chromium 151.0.7922.34 for the mobile and desktop
  browser matrix; Lighthouse 12.6.1 used that pinned browser for its recorded
  local audit.
- Fabricated calculator inputs only. No profile, cookies, storage state or
  credentials were captured.
- Snapshot refresh: `npm run test:browser:update`.
- Browser matrix: `npm run test:browser`.
- Performance matrix: `npm run test:lighthouse`.

## Automated results

- The 23 September 2026 count is in Runs at a glance. The 2 capture
  specs are not part of that count: they run under a different config and
  project, and are described under Limits. Eleven approved routes passed the
  mobile and desktop page-shell matrix: one visible `h1`, `main#main`, primary
  navigation, no document-level horizontal overflow, no browser health errors,
  and no serious or critical Axe findings.
- The missing-route positive control proved that an unapproved HTTP 404 fails
  the health collector; the paired allow-list case passed only for its exact
  route and status.
- The homepage exposes one Tools action and exactly one Adopt and Verify section.
  The retired hash and path resolve quietly to the homepage. Protected fonts settle before line measurement: the
  desktop masthead has 2 lines, the mobile masthead has no more than 3,
  and both route words stay intact at the 900-pixel wide-layout seam.
- Keyboard traversal reaches the last mobile primary-navigation link after the
  row scrolls, then reaches and activates the final catalogue category. The
  homepage has no document overflow at 320, 390, 768 or 1440 CSS pixels.
- The first calculator fieldset begins within the initial 390 by 844 mobile
  viewport. Its completed ledger also remains inside a 320-pixel document and
  keeps the levy value unbroken.
- The homepage proof retains lazy loading and low fetch priority. The browser
  scrolls it into view, confirms a positive natural width, awaits `decode()`
  and verifies its 868 by 580 intrinsic dimensions before either homepage
  baseline is captured.
- The calculator journey explicitly selected the base-rate branch, submitted
  fabricated Formula B figures, verified branch, eligible wages, levy and the
  explanatory comparison, and rechecked document overflow after rendering the
  result in both viewports.

## Inspected visual baselines

Each snapshot first loads the bundled webfont faces, then reloads from the
warm browser cache. This makes the production `font-display: optional` choice
deterministic on local and hosted Windows runners without changing that choice.

- Desktop homepage, 1440 by 5388: the masthead occupies exactly 2 lines; one
  ruled Adopt and Verify register appears after the separate trust
  band; each route word stays on one line; the current result proof is visible;
  and the principles resolve as one lead cell beside 4 supporting cells.
- Mobile homepage, 390 by 7734: the masthead occupies 3 lines; primary
  navigation remains one horizontal row; no page edge is clipped; the decoded
  Formula B proof is visible with its values and caption; and the principles
  collapse to 5 legible cells.
- Mobile calculator result, 358 by 528: each label and value has separate
  alignment, numeric values remain unbroken, the green levy is dominant and the
  complete Formula B explanation is readable.

Each baseline passed its maximum one per cent pixel-difference assertion after
the approved refresh.

## Lighthouse results

Twelve new JSON reports were written under `work/lighthouse`, with 3 runs
for each route. The configured median assertions all passed.

| Route | Performance | Accessibility | Best Practices | SEO | LCP | CLS | Total blocking time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Homepage | 0.98 | 1.00 | 1.00 | 1.00 | 1,952.983 ms | 0 | 0 ms |
| Tools | 0.98 | 1.00 | 1.00 | 1.00 | 1,802.733 ms | 0 | 0 ms |
| Evidence | 0.98 | 1.00 | 1.00 | 1.00 | 1,955.536 ms | 0 | 0 ms |
| Coal LSL calculator | 0.98 | 1.00 | 1.00 | 1.00 | 1,953.106 ms | 0 | 0 ms |

## Keyboard and focus review

- On the homepage, the first Tab exposed `Skip to content` with a solid 3 px
  focus outline. Enter set the `#main` target, and the next Tab continued with
  the first main-content call to action instead of replaying the header links.
- On the calculator, Tab traversed the shared navigation, one tab stop for the
  payment-method radio group, all numeric fields, `Add a bonus`, `Calculate`,
  the employee label field and `Add to table` in document order.
- Each reviewed calculator control had the same solid 3 px focus outline.
  Radio-group arrow-key behaviour remains native browser behaviour.

## 200% zoom review

- Chrome's own zoom control reported 200%. At that setting the CSS
  viewport was 531 px wide and both the homepage and calculator reported a
  531 px document scroll width, so neither introduced horizontal page scroll.
- The calculator's radio control, 4 numeric inputs, 2 action buttons,
  employee label input and table button each scrolled into view when focused.
  A hit test at the focused control's centre found it visible and unobscured.
- Visual inspection found readable reflow, full-width form controls and no
  clipped calculator actions. Chrome was reset to 100% afterwards.

## Forced-colours review

- Chrome DevTools forced-colours emulation made
  `(forced-colors: active)` match on both pages.
- The homepage retained white body text, yellow links and a cyan 3 px focus
  outline without horizontal overflow.
- The calculator retained visible field and button borders, a distinct cyan
  selected radio state, readable result content and the cyan focus outline.
- Emulation was disabled afterwards and both tabs reported forced colours as
  inactive.

## Design-taste preflight

The finished refinement was checked as a preservation-led public accounting
register at `DESIGN_VARIANCE: 6`, `MOTION_INTENSITY: 2` and
`VISUAL_DENSITY: 5`.

- The site remains one true-black dark theme with stamp green as its only
  accent. Alert red remains reserved for refusal and warning semantics. Content
  and register surfaces stay square, while controls use the single documented
  2px control radius.
- The display serif (IBM Plex Serif at this review; Besley since 24 September
  2026) remains justified by the statutory-note and public-register identity. The centred homepage masthead remains justified as the ceremonial
  artefact rather than a generic split hero.
- The hero has its public-register label, 2-line desktop or three-line mobile
  masthead, concise identity sentence and one Tools action. The trust band is
  separate. Adopt and Verify occur once in the register, have distinct intent
  and do not wrap on the wide layout.
- The desktop primary navigation stays on one line. Mobile navigation stays on
  one keyboard-scrollable row. The catalogue index is also keyboard reachable.
- Exactly 3 homepage technical labels remain, and each carries evidence or
  register context rather than decorative section numbering. The catalogue is
  grouped by 4 category destinations and the principles contain exactly 5
  cells with one visual lead.
- The only product proof is the real local Formula B calculator result. It is
  fabricated-data-only evidence rather than generated imagery, stock imagery or
  a div-built fake product preview.
- No document overflow was measured at 320, 390, 768 or 1440 CSS pixels. Normal
  focus produced a solid 3px green outline. Reduced-motion emulation matched,
  changed root scrolling to `auto` and reduced the tested link transition to a
  near-instant duration. Forced-colours emulation matched, retained solid 3px
  focus outlines and calculator input borders, and produced zero overflow.
- The revised homepage and calculator strings contain no emoji, em dash, en
  dash or banned generic marketing phrase. The added strings were read against
  the Australian English requirement; `judgement` and `lodgement` remain the
  visible spellings.
- Motion remains limited to 160ms feedback and a one-pixel button press. There
  is no marquee, scroll cue, reveal, parallax, scroll listener, GSAP or perpetual
  animation. The calculator is synchronous, so a loading treatment does not
  apply; its ready, validation, error and result states remain present.
- There is no logo wall, testimonial, quote, image overlay, version label,
  decorative status dot, fake precision, progress track, weather strip,
  hand-drawn icon or mixed design system to assess. The grouped 10-tool public
  register is intentionally visible in document flow rather than hidden behind
  a marketing carousel or disclosure.
- Lighthouse confirms every route below 2.5 seconds median LCP, zero CLS and
  zero total blocking time.

The contextual exceptions are deliberate and approved: dark-only delivery and
true black, the display serif (IBM Plex Serif at this review, Besley since
24 September 2026), stamp green, sharp ruled geometry, 2px controls, the
centred manifesto masthead and one real local proof instead of the skill's
generated-image default. The measured masthead sizing, tracking, 23rem wide
route rail and mobile spacing also replace the plan's literal estimates because
they are what satisfy the binding line-count, no-wrap, keyboard and overflow
outcomes with the protected fonts.

The proof writer uses a unique temporary sibling and atomic replacement rather
than a direct final-path write. The original recorded WebP was 30,050 bytes,
868 by 580, and decoded in both homepage projects.

## Limits

The automated Axe scan covers detectable rules and this hands-on pass covers
the recorded keyboard, focus, reflow and forced-colours scenarios. It does not
replace assistive-technology testing, a complete WCAG audit or testing with
real client data.

The source checker validates the committed proof's RIFF/WEBP container marker
and 80 KB limit, but does not independently parse its intrinsic dimensions or
fully decode it. The browser checks provide decode evidence for the 868 by 580
desktop and 780 by 1192 mobile images; source-level image parsing remains an explicit
deferred limitation.

From 10 September 2026, the focused capture check renders the same fabricated
Formula B result at 2 sizes: desktop at 868 by 580 and mobile at 390 by 596
CSS pixels with scale 2, producing a 780 by 1192 image. Each fresh render and
its published WebP must have the RIFF/WEBP container, expected canvas dimensions
and a file size no greater than 80,000 bytes. The published files are
`assets/coal-lsl-calculator.webp` and `assets/coal-lsl-calculator-mobile.webp`.
`npm run capture:coal-lsl-proof` selects `--update-snapshots=all`, validates each
fresh render and writes both tracked files instead of checking the existing
files. `npm run test:capture` validates both fresh and published outputs without
writing them. `renderCoalLslProofPage` checks Formula A, Formula B, eligible
wages, levy, branch and explanation against the shared `COAL_LSL_PROOF` fixture,
and rejects content that exceeds either capture height. The homepage keeps the
fixed proof in a native disclosure; print styles expose it without requiring
the reader to open it first.

The rendered bytes are never compared with the published bytes. That WebP comes
from `canvas.toDataURL` in whichever Chromium the runner carries, over a PNG
whose text the host rasterised, so the same page encodes to a different file on
a different machine: an earlier proof was 30,050 bytes and a Linux render of
it came back at 28,078. CI runs the capture on `windows-2025` against a proof
captured elsewhere, where byte equality cannot pass. The check writes the
tracked proof only when snapshot-update mode is explicit. It runs under
`playwright.capture.config.mjs` in the `proof-chromium` project, alongside the
social-card capture spec, so neither is part of the `npm run test:browser`
count above.

The repository commits 3 screenshot baselines for `win32` only, 2
full-page homepage captures and one capture of the calculator result panel.
`win32` is the platform the browser job runs on. A run on another platform has
no baseline to compare against, so it writes one and reports the test as
failed. The counts above are therefore the matrix as collected, not a claim
that every test passes on every platform.
