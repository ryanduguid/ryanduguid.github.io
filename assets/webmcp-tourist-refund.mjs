// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the tourist refund scheme: GST Act s 168-5, GST Regulations Division 168 and WET Act
// s 25-5 for goods bought from one registered supplier. Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'touristRefund' | 'TOURIST_REFUND_YEARS'>} calculate */
export function touristRefundTool(kit, calculate) {
  const { tool, text, choice, record, whole, CALCULATORS } = kit;
  const years = calculate.TOURIST_REFUND_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what });
  const item = record({
    date: text('date', 'Day bought, YYYY-MM-DD, on or before the departure.'),
    goods: choice(['general', 'wine', 'other_alcohol', 'tobacco'], 'Kind of goods.'),
    price: text('trillionCost', 'Price paid including GST in AUD.'),
    gst: text('trillionCost', 'GST on the tax invoice in AUD, at most one eleventh of the price.'),
    taxableSupply: fact('The supply is a taxable supply.'),
    taxInvoice: fact('A tax invoice accompanies the acquisition.'),
    partlyConsumed: fact('The goods are partly consumed when the traveller leaves.'),
    wineTaxBorne: fact('Wine only, required: wine tax is taken to have been borne on it (WET Act s 31-10).'),
    wineTaxRefundedOrCredited: fact('Wine only, required: wine tax on it was refunded or credited (refused).'),
  }, ['date', 'goods', 'price', 'gst', 'taxableSupply', 'taxInvoice', 'partlyConsumed']);
  return tool({
    name: 'calculate_tourist_refund',
    title: 'Tourist refund calculator',
    description: 'For a departure from 1 November 2025 in 2025-26 or 2026-27: whether a traveller\'s goods from one registered supplier '
      + 'qualify for the tourist refund scheme (GST Act s 168-5, GST Regulations regs 168-5.02 to 168-5.10, WET Act s 25-5), with each '
      + 'condition and its authority, and the GST and wine tax refunded (wine tax: 29% of half the GST-inclusive price, WET Regulations '
      + 'reg 25-5.03). Conditions: at least $300 including GST from the supplier, goods exported as accompanied baggage within 60 days '
      + 'after purchase, verification at least 30 minutes (aircraft) or 60 minutes (ship) before departure. Amounts in AUD, unrounded '
      + 'for cash. Does not cover services, external Territory residents or more than one supplier.',
    inputSchema: record({
      year: choice([...years], `Financial year of the departure, ${years[0]} to ${years.at(-1)}.`),
      departureDate: text('date', 'Departure day, YYYY-MM-DD, from 1 November 2025 and inside the year.'),
      departingBy: choice(['aircraft', 'ship'], 'Leaving on an aircraft or a ship.'),
      minutesBeforeDeparture: whole(0, 10080, 'Minutes before the scheduled departure the TRS verification is completed.'),
      crewOrInChargeInEmployment: fact('Leaving in the course of employment as crew of, or in charge of, the aircraft or ship.'),
      trsPort: fact('Leaving at an airport or seaport where the scheme is administered.'),
      accompaniedBaggage: fact('The goods are exported as accompanied baggage.'),
      verificationComplied: fact('The tax invoice and what an officer requested were presented, checked goods\' invoices endorsed.'),
      acquiredByTraveller: fact('The traveller made the acquisition.'),
      supplierRegistered: fact('The supplier is registered for GST.'),
      items: { type: 'array', maxItems: 1000, items: item, description: 'From 1 to 1,000 items bought from the one supplier.' },
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'departureDate', 'departingBy', 'minutesBeforeDeparture', 'crewOrInChargeInEmployment', 'trsPort', 'accompaniedBaggage',
      'verificationComplied', 'acquiredByTraveller', 'supplierRegistered', 'items']),
    run(input) {
      const r = calculate.touristRefund({ departure_date: input.departureDate, departing_by: input.departingBy,
        crew_or_in_charge_in_employment: input.crewOrInChargeInEmployment, trs_port: input.trsPort,
        accompanied_baggage: input.accompaniedBaggage, minutes_before_departure: input.minutesBeforeDeparture,
        verification_complied: input.verificationComplied, acquired_by_traveller: input.acquiredByTraveller,
        supplier_registered: input.supplierRegistered, year: input.year, scope_confirmed: input.scopeConfirmed ?? true,
        items: input.items.map((/** @type {Record<string, any>} */ x) => ({ date: x.date, goods: x.goods, price: x.price, gst: x.gst,
          taxable_supply: x.taxableSupply, tax_invoice: x.taxInvoice, partly_consumed: x.partlyConsumed,
          ...(x.wineTaxBorne === undefined ? {} : { wine_tax_borne: x.wineTaxBorne }),
          ...(x.wineTaxRefundedOrCredited === undefined ? {} : { wine_tax_refunded_or_credited: x.wineTaxRefundedOrCredited }) })) });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}tourist-refund/` };
    },
  });
}
