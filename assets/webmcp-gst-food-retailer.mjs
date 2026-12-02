// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for a food retailer's simplified accounting methods: GST Act Division 123 and the determinations
// F2017L01274, F2025L01055 and F2026L01275, one tax period at a time. Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** Each optional input, the tool's name then the command's. */
const OPTIONAL = [['totalSales', 'total_sales'], ['retailerType', 'retailer_type'], ['stockRole', 'stock_role'],
  ['fuelAndPostSales', 'fuel_and_post_sales'], ['fuelAndPostPurchases', 'fuel_and_post_purchases'], ['pbsSales', 'pbs_sales'],
  ['nonPbsSales', 'non_pbs_sales'], ['otcSales', 'otc_sales'], ['nonPbsPurchases', 'non_pbs_purchases'], ['otcPurchases', 'otc_purchases'],
  ['gstFreePurchases', 'gst_free_purchases'], ['gstFreeSales', 'gst_free_sales'], ['tradingStarted', 'trading_started'],
  ['methodStarted', 'method_started']];
const SAMPLES = [['purchasesSample', 'purchases_sample'], ['firstTaxPeriodSample', 'first_tax_period_sample'], ['salesSample', 'sales_sample']];
/** Each eligibility fact, the tool's name, the command's and its description. */
const FACTS = [
  ['samePremisesTaxableAndGstFreeFood', 'same_premises_taxable_and_gst_free_food', 'F2017L01274 s 4(1)(a): sells taxable and GST-free food from the same premises.'],
  ['adequatePointOfSaleEquipment', 'adequate_point_of_sale_equipment', 'Has point-of-sale equipment that records taxable and GST-free sales apart: false for the 2017 methods (s 4(1)(c)), true for supermarket_sales_percentage (F2025L01055 s 6(e)).'],
  ['projectedGstFreeAtMost5Percent', 'projected_gst_free_at_most_5_percent', 'The 5% methods: the projected share is 5% or less, of GST-free purchases resold GST-free in all trading stock purchases (stock purchases, F2017L01274 s 6(5)) or of GST-free trading sales in all trading sales (snapshot, s 7(5)).'],
  ['retailerTypeDefinitionMet', 'retailer_type_definition_met', 'business_norms (F2017L01274 ss 5 and 8): the business meets every part of the definition of its retailerType.'],
  ['registeredThroughout', 'registered_throughout', 'F2025L01055 s 6(a) or F2026L01275 s 6(a): registered for GST throughout the tax period.'],
  ['mainlySupermarketOrConvenienceRange', 'mainly_supermarket_or_convenience_range', 'F2025L01055 s 6(b).'],
  ['convertedTaxableSalesUnder5Percent', 'converted_taxable_sales_under_5_percent', 'F2025L01055 s 6(c).'],
  ['mainlySellsFuel', 'mainly_sells_fuel', 'F2025L01055 s 6(f).'],
  ['section7_3GoodsLeftOut', 'section_7_3_goods_left_out', 'F2025L01055 s 7(3): the amounts leave out the goods it excludes, alcoholic beverages included.'],
  ['restaurantCafeOrCatering', 'restaurant_cafe_or_catering', 'F2026L01275 s 6(b): carries on a restaurant, cafe or catering business.'],
];
const TURNOVERS = [['samTurnover', 'sam_turnover', 'F2017L01274 s 4(1)(b) and s 8: SAM turnover in AUD, the GST-exclusive trading sales of the last or projected current financial year, less PBS prescription sales for a pharmacy and fuel and Australia Post agency sales for a rural convenience store under business norms; $2,000,000 or less qualifies.'],
  ['gstTurnover', 'gst_turnover', 'F2025L01055 s 6(d) or F2026L01275 s 6(c): GST turnover in AUD; $2,000,000 or less qualifies.']];

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'gstFoodRetailer' | 'GST_FOOD_METHODS' | 'GST_FOOD_YEARS'>} calculate */
export function gstFoodRetailerTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.GST_FOOD_YEARS;
  const money = (/** @type {string} */ what) => text('trillionCost', `${what} in AUD.`);
  const sample = (/** @type {number} */ days, /** @type {string} */ what, /** @type {string} */ basis) => record({
    start: text('date', `First day of the ${days}-day sample, YYYY-MM-DD.`), end: text('date', `Last day of the ${days}-day sample, YYYY-MM-DD.`),
    gstFree: money(`GST-free ${what} in the sample`), total: money(`All ${what} in the sample${basis}, more than nil`),
  }, ['start', 'end', 'gstFree', 'total']);
  const purchases = sample(28, 'trading stock purchases', ', GST included');
  return tool({
    name: 'calculate_gst_food_retailer_sam',
    title: 'Food retailer simplified accounting methods calculator',
    description: 'One tax period\'s GST-free and other trading sales and trading stock purchases for a food retailer under a simplified '
      + 'accounting method (GST Act Division 123): business norms, stock purchases or snapshot (F2017L01274), the sales percentage method '
      + 'for supermarkets and convenience stores (F2025L01055, from 9 September 2025) or the purchases snapshot for restaurants, cafes and '
      + 'caterers (F2026L01275, from 24 September 2026), with trading stock input tax credits for the last 2. Each method\'s eligibility '
      + 'facts are required and only the inputs it reads are taken; any other is refused. Amounts in AUD, rounded to the cent. Does not '
      + 'choose a method, decide which goods are GST-free or work annual tax periods.',
    inputSchema: record({
      method: choice([...calculate.GST_FOOD_METHODS], 'The simplified accounting method.'),
      year: choice([...years], `Financial year holding the tax period, ${years[0]} to ${years.at(-1)}.`),
      taxPeriodStart: text('date', 'First day of the tax period, YYYY-MM-DD.'),
      taxPeriodEnd: text('date', 'Last day of the tax period, YYYY-MM-DD.'),
      tradingStockPurchases: money('Trading stock purchases in the tax period, GST included (total consideration, F2025L01055 s 7(1) and F2026L01275 s 7 step 1)'),
      eligibility: record(Object.fromEntries([...FACTS.map(([name, , what]) => [name, { type: /** @type {const} */ ('boolean'), description: what }]),
        ...TURNOVERS.map(([name, , what]) => [name, text('trillionCost', what)])]), []),
      totalSales: money('Trading sales in the tax period, GST included for supermarket_sales_percentage (F2025L01055 s 7(1) step 3); every method but restaurant_purchases_snapshot'),
      retailerType: choice(['cake_shop', 'continental_delicatessen', 'convenience_store', 'fresh_fish_shop', 'health_food_shop', 'hot_bread_shop',
        'rural_convenience_store', 'pharmacy'], 'business_norms: the kind of retailer (F2017L01274 s 5).'),
      stockRole: choice(['converter', 'reseller'], 'business_norms convenience stores, and the stock purchases methods (reseller only).'),
      fuelAndPostSales: money('rural_convenience_store: fuel and Australia Post agency sales'),
      fuelAndPostPurchases: money('rural_convenience_store: fuel and Australia Post agency purchases'),
      pbsSales: money('pharmacy: PBS prescription sales'), nonPbsSales: money('pharmacy: non-PBS prescription sales'),
      otcSales: money('pharmacy: over-the-counter sales'), nonPbsPurchases: money('pharmacy: non-PBS prescription purchases; with otcPurchases it must add up to tradingStockPurchases, so purchases including PBS stock are refused (F2017L01274 s 5(3)(b) names no PBS share)'),
      otcPurchases: money('pharmacy: over-the-counter purchases; with nonPbsPurchases it must add up to tradingStockPurchases'),
      gstFreePurchases: money('Actual GST-free trading stock purchases (every-period and 5% methods)'),
      gstFreeSales: money('supermarket_sales_percentage: GST-free sales'),
      purchasesSample: purchases,
      firstTaxPeriodSample: purchases,
      salesSample: sample(14, 'trading sales', ''),
      productLines: { type: 'array', maxItems: 50, description: 'The 5% methods: from 1 to 50 product lines resold GST-free.',
        items: record({ gstFreePurchases: money('The line\'s GST-free purchases'),
          markupPercent: text('trillionCost', 'The line\'s mark-up in per cent.') }, ['gstFreePurchases', 'markupPercent']) },
      tradingStarted: text('date', 'Day trading started, if in the financial year, YYYY-MM-DD.'),
      methodStarted: text('date', 'restaurant_purchases_snapshot, F2026L01275 s 7(d) only: day the retailer started using the method, YYYY-MM-DD, given only if it cannot use a 4-week sample in 1 June to 31 July or 1 December to 31 January under s 7(a) or (b). When given, the sample for the tax period it started in must fall within that tax period; omit it for a June or July sample.'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['method', 'year', 'taxPeriodStart', 'taxPeriodEnd', 'tradingStockPurchases', 'eligibility']),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = { method: input.method, tax_period_start: input.taxPeriodStart, tax_period_end: input.taxPeriodEnd,
        trading_stock_purchases: input.tradingStockPurchases, year: input.year, scope_confirmed: input.scopeConfirmed ?? true,
        eligibility: Object.fromEntries([...FACTS, ...TURNOVERS].filter(([name]) => input.eligibility[name] !== undefined)
          .map(([name, key]) => [key, input.eligibility[name]])) };
      for (const [name, key] of OPTIONAL) if (input[name] !== undefined) call[key] = input[name];
      for (const [name, key] of SAMPLES) {
        const s = input[name];
        if (s !== undefined) call[key] = { start: s.start, end: s.end, gst_free: s.gstFree, total: s.total };
      }
      if (input.productLines !== undefined) {
        call.product_lines = input.productLines.map((/** @type {Record<string, string>} */ line) => ({ gst_free_purchases: line.gstFreePurchases,
          markup_percent: line.markupPercent }));
      }
      const r = calculate.gstFoodRetailer(call);
      return { ...r, currency: 'AUD', source: `${CALCULATORS}gst-food-retailer/` };
    },
  });
}
