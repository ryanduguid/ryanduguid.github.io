// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The super lump sum tax page works one of four things, as the form's first choice says: the most
// income tax, the amount the fund withholds from a lump sum or from an income stream payment, or the tax
// on a departing Australia superannuation payment.

import { daspTaxResult } from './dasp-tax.mjs';
import { fieldError } from './money.mjs';
import { sbtTaxResult } from './super-benefit-tax.mjs';
import { streamWithholdingResult, superWithholdingResult } from './super-withholding.mjs';

/** How each refusal of the lump sum's fields starts, and the field to mark. */
const FIELDS = [['The payment date must fall', 'paid'], ['Choose who receives the benefit', 'recipient'],
  ['The lump sum cannot exceed', 'benefit'], ['The interest’s tax free component cannot', 'interest-free'], ['The element untaxed in the fund cannot', 'untaxed'],
  ['Enter whether the untaxed element', 'service'], ['Enter the member’s date of birth', 'born'], ['The date of birth must be before', 'born'],
  ['Enter whether the member has a terminal', 'terminal'], ['Enter whether the benefit is a disability', 'disability'],
  ['Enter the untaxed plan cap amount used', 'plan-used'], ['The untaxed plan cap amount used cannot', 'plan-used'],
  ['Enter whether the payee gave the fund a TFN', 'tfn'], ['Enter whether the payee is a foreign resident', 'foreign']];

/** The page's result for the calculation chosen. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function superBenefitTaxResult(value, aud) {
  const calculation = value('calc');
  if (calculation === 'stream') return streamWithholdingResult(value, aud);
  if (calculation === 'dasp') return daspTaxResult(value, aud);
  try {
    return calculation === 'withholding' ? superWithholdingResult(value, aud) : sbtTaxResult(value, aud);
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    if (message.startsWith('The lump sum and the value')) throw fieldError(message, Number(value('benefit')) === 0 ? 'benefit' : 'interest');
    const found = FIELDS.find(([start]) => message.startsWith(start));
    throw Object.assign(/** @type {Error} */ (error), found && { field: found[1] });
  }
}
