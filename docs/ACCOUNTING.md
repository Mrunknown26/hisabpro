# Accounting

- Sales debit receivables and credit revenue and output GST. Goods also debit COGS and credit inventory at the carrying value when posted.
- Purchases credit supplier payables and debit inventory or operating expenses. GST marked eligible debits input GST. Ineligible GST is part of stock or expense cost.
- Settlements and refunds move money between a payment account and the relevant AR or AP control account. Unapplied settlements remain advances in the party ledger. Document balances use active allocations, returns and refunds, rather than cash movement totals.
- Expense posting uses cash, bank or payable depending on the supplied payment account. Transfers post between financial accounts and do not alter income or expense.
- Opening party, stock and financial-account balances use opening balance equity. Stock adjustment entries account for differences separately.
- Reversals retain original entries and write opposite lines on the reversal date. Returns create credit or debit notes with original item and tax values prorated over returned quantities. A return against an already paid document creates a refundable balance and the Payments workflow records the refund against that document.

The engine rounds quantity times price to paise, applies item discounts, allocates fixed document discounts by discounted line value, and then calculates GST. Inclusive amounts extract tax using the supplied rate. It splits intrastate tax between CGST and SGST at paise precision and preserves their sum. Round-off is stored separately and allocated proportionally on returns. Tax jurisdiction uses supplier state and manually entered place of supply. A reviewed override requires a reason. GST return summaries are accounting aids.

Inventory uses moving weighted average in posting order. Negative stock is rejected. Each outward movement stores its issued carrying value and each sold line stores its COGS. Sales returns reinstate the original issued value for the returned quantity. Supplier returns remove current carrying value and put any difference versus the original purchase value in COGS. Backdated posting does not recompute previously issued inventory costs.

Documents number by configured prefix and April-to-March financial-year start. Supplier bill references are unique per supplier. Corrections preserve financial history, so a cancelled bill's source reference stays reserved. Documents with allocated payments or linked returns use controlled corrections instead of direct cancellation. Profit reporting uses journal revenue, COGS and expenses. Open invoice or bill ageing is current outstanding shown against the original due date. Party ledger reports also reflect advances and opening balances.
