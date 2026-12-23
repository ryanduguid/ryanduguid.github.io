// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { transferDuty } from './business-core.mjs';

const LAND_USES = new Map([['residential', 'residential land'], ['primary', 'primary production land'], ['other', 'commercial or other land']]);
/** @typedef {{scale?: string[][], note: string}} LandDuty a scale that replaces the published one, and what to say */
// Where duty on land that is not residential departs from the published scale, or may. Sources read
// 22 December 2026. The published scale covers every other pair:
// Queensland Revenue Office: the rates apply to 'transactions involving dutiable property, including
// transfers of commercial or investment property'. WA Transfer Duty Fact Sheet: 'The general rate of
// transfer duty applies to a dutiable transaction, unless the Duties Act provides otherwise.' Duties Act
// 2001 (Tas) s 29 and Duties Act 2000 (Vic) s 28 (version 141) each set 1 rate that applies 'unless other
// provision is made by this Chapter', and Stamp Duty Act 1978 (NT) Schedule 1 clause 1(2) (in force at
// 27 November 2026) 1 rate for 'a conveyance of dutiable property'. None turns on how the land is used.
/** @type {Map<string, LandDuty>} */
const LAND_DUTY = new Map([
  // Stamp Duties Act 1923 (SA), version 15.9.2026, s 105A(3) to (5): 'No liability to duty arises in relation
  // to a conveyance or transfer of property to which this section applies', an interest in qualifying land
  // executed on or after 1 July 2018 and not under a contract entered into before then.
  ['AU-SA other', { scale: [['0', '', '0', '0', 'whole-value']],
    note: 'No duty arises on qualifying land, which is neither residential nor primary production land, transferred on or after '
      + '1 July 2018, unless the contract was made before that date (Stamp Duties Act 1923 (SA) s 105A). Land that could be lived in '
      + 'counts as residential even if it is also used for business, with exceptions such as hotels. So does vacant land in a zone that '
      + 'allows homes or other accommodation' }],
  // Section 2(1) excludes land 'taken to be used for primary production in accordance with subsection (1f)'
  // from qualifying land. RevenueSA: 'stamp duty is payable at conveyance rates'.
  ['AU-SA primary', { note: 'The general rates apply. No duty arises on qualifying land in South Australia, but primary production land is not '
    + 'qualifying land (Stamp Duties Act 1923 (SA) ss 2 and 105A)' }],
  // DI2026-155 (ACT), from 1 July 2026, s 7 Table 3, commercial transfer rate: 'less than or equal to $2 100 000'
  // 'nil'; more than that 'a flat rate of $5.00 per $100 applied to the total dutiable amount'. Section 6 applies
  // it to property used 'partly or wholly for a commercial purpose', which is any purpose other than
  // residential, primary production or a home business (s 3).
  ['AU-ACT other', { scale: [['0', '2100000', '0', '0', 'whole-value'], ['2100000', '', '0', '5', 'whole-value']],
    note: 'The ACT’s commercial rate from 1 July 2026 is nil up to $2,100,000 and $5.00 per $100 of the whole value above it. It applies '
      + 'if any part of the land is, or will be, used for a commercial purpose (DI2026-155, Part 3)' }],
  ['AU-ACT primary', { note: 'This rate applies only if no part of the land is, or will be, used for a commercial purpose. Otherwise the '
    + 'ACT’s commercial rate applies to the whole value (DI2026-155, Parts 2 and 3)' }],
  // Duties Act 2000 (Vic) ss 69AO to 69AQ, and the State Revenue Office: a property already in the reform 'may be
  // exempt from land transfer duty', and 'Land transfer (stamp) duty applies to an entry transaction'.
  // Duties Act 2000 (Vic) s 69AE: a young farmer 'is entitled to an exemption from duty' where the dutiable value 'does
  // not exceed $600 000', and pays 'a concessional amount' where it 'does not exceed $750 000'; s 69AF covers more than
  // 1 transfer. The State Revenue Office gives the same limits for 'a single parcel of farmland'. Section 56 covers
  // 'Transfers of farms to relatives or charities'.
  ['AU-VIC primary', { note: 'This is the duty before any exemption or concession. A young farmer’s first farmland may be exempt if it is '
    + 'worth up to $600,000, and may pay less if it is worth up to $750,000; other rules apply to more than 1 parcel (Duties Act 2000 '
    + '(Vic) ss 69AD to 69AF). A transfer of a family farm to a relative may also be exempt (s 56)' }],
  ['AU-VIC other', { note: 'This is the duty before any exemption or concession. Land that has already entered Victoria’s commercial and '
    + 'industrial property tax reform may be exempt whilst it keeps a qualifying use (Duties Act 2000 (Vic) ss 69AO to 69AQ). Commercial, '
    + 'industrial and extractive industry property in regional Victoria may get a 50% concession' }],
]);

/** Transfer duty on a dutiable value for one land use, before any home buyer concession: transferDuty on the
 * jurisdiction's published scale, which assumes residential land, or on the scale LAND_DUTY puts in its place.
 * NSW premium duty, the last bracket of its scale, applies to residential land as section 32A(3) of the
 * Duties Act 1997 (NSW) defines it. Section 32B apportions it where that land has another use and section
 * 32C where it exceeds 2 hectares, so above the threshold other land is refused (read 22 December 2026).
 * @param {string} value the dutiable value in whole dollars
 * @param {readonly (readonly string[])[]} scale the jurisdiction's published scale, as transferDuty takes it
 * @param {string} place the jurisdiction's code, such as 'AU-NSW'
 * @param {string} use 'residential', 'primary' for primary production, or 'other'
 * @param {string} buyer 'general', or a first home buyer's 'established' or 'new' home */
export function landTransferDuty(value, scale, place, use, buyer) {
  const land = LAND_USES.get(use);
  if (!land) throw new Error('Choose what the land is used for.');
  if (use !== 'residential' && buyer !== 'general') {
    // The field is the id of the home buyer option on the calculator page.
    throw Object.assign(new Error('First home buyer duty is for a home. Choose general rates for this land, or choose residential land.'),
      { field: `transfer-duty-buyer-${buyer}` });
  }
  const special = LAND_DUTY.get(`${place} ${use}`);
  const applied = special?.scale ?? scale;
  const r = transferDuty(value, applied);
  let note = special?.note;
  if (place === 'AU-NSW' && r.bracket === scale.length - 1) {
    if (use !== 'residential') {
      throw new Error('Not computed: NSW land worth more than $3,870,000 may pay premium duty on a residential part, or on 2 hectares of '
        + 'a larger residential parcel (Duties Act 1997 (NSW) ss 32A, 32B and 32C). If no part is residential land under section 32A, '
        + 'duty is $52,237 plus $5.50 for every $100, or part of $100, over $1,290,000.');
    }
    note = 'Premium duty applies to residential land only; other land continues at $5.50 for every $100 over $1,290,000';
  }
  return { ...r, scale: applied, label: `General transfer duty, ${land}`, note };
}
