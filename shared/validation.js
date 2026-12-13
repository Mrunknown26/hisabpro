import { z } from 'zod';

const decimal = /^(?:\d{1,10}(?:\.\d{1,3})?|\.\d{1,3})$/;
export const quantity = z.string().regex(decimal, 'Use up to three decimal places');
export const money = z.string().regex(/^(?:\d{1,10}(?:\.\d{1,2})?|\.\d{1,2})$/, 'Use up to two decimal places');
export const date = z.string().date().refine(value => value >= '1000-01-01', 'Invalid business date');
export const id = z.string().uuid();
const text = (length = 255) => z.string().trim().max(length);
const note = text(4000).default('');
const name = text(160).min(1);
const state = z.string().regex(/^(?:\d{2})?$/).default('');
const gstin = z.string().trim().toUpperCase().regex(/^(?:[0-9A-Z]{15})?$/).default('');
const method = z.enum(['Cash','UPI','Bank transfer','Cheque','Card','Other']).default('Other');
const optionalDate = date.or(z.literal('')).default('');
const optionalId = id.or(z.literal('')).default('');
const finance = { date, notes: note, reference: text().default('') };
export const party = z.object({
  name, kind: z.enum(['customer','supplier','both']), phone: text(30).default(''), gstin,
  contact: text().default(''), whatsapp: text(30).default(''), email: text().default(''),
  pan: text(10).default(''), billingAddress: note, shippingAddress: note, city: text().default(''),
  state: text().default(''), stateCode: state, pin: text(10).default(''),
  openingBalance: money.default('0'), openingType: z.enum(['RECEIVABLE','PAYABLE']).default('RECEIVABLE'),
  openingDate: optionalDate, creditLimit: money.default('0'),
  creditPeriod: z.coerce.number().int().min(0).max(3650).default(0), notes: note,
});
export const product = z.object({
  name, sku: text(64).min(1), barcode: text(100).default(''), hsn: text(16).default(''),
  category: text().default(''), productType: z.enum(['GOODS','SERVICE']), unit: text(24).min(1),
  purchasePrice: money, sellingPrice: money, rate: money, inclusive: z.boolean().default(false),
  openingStock: quantity.default('0'), openingDate: optionalDate, lowStock: quantity.default('0'), description: note,
});
export const account = z.object({
  name, accountType: z.enum(['BANK','CASH','UPI_CLEARING','WALLET','OTHER']), bank: text().default(''),
  holder: text().default(''), accountNumber: text(50).default(''), ifsc: text(16).default(''),
  branch: text().default(''), openingBalance: money.default('0'), openingDate: optionalDate, notes: note,
});
export const preferences = z.object({
  name: text(160).default(''), address: note, gstin, stateCode: state, bankDetails: note, terms: note,
  logo: z.string().max(90000).regex(/^(?:data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2})?$/).default(''),
  invoicePrefix: z.string().regex(/^[A-Z0-9]{1,12}$/).default('INV'),
  purchasePrefix: z.string().regex(/^[A-Z0-9]{1,12}$/).default('PUR'),
});
const item = z.object({
  productId: id, description: note, hsn: text(16).default(''), unit: text(24).default(''),
  quantity, price: money, discountType: z.enum(['FIXED','PERCENT']).default('FIXED'),
  discount: money.default('0'), rate: money, inclusive: z.boolean().default(false),
  taxClass: z.enum(['TAXABLE','ZERO','EXEMPT','NIL','NON_GST']).default('TAXABLE'),
  eligible: z.boolean().default(false),
});
export const document = z.object({
  ...finance, partyId: id, dueDate: optionalDate, supplierNumber: text(110).default(''),
  billingAddress: note, shippingAddress: note, gstin, supplierState: state, placeOfSupply: state,
  taxOverride: z.enum(['AUTO','INTRA','INTER']).default('AUTO'), overrideReason: text().default(''),
  terms: note, paymentTerms: text().default(''), discount: money.default('0'),
  round: z.boolean().default(false), items: z.array(item).min(1).max(100),
  paid: money.default('0'), accountId: optionalId, method,
});
export const payment = z.object({
  ...finance, partyId: id, accountId: id, direction: z.enum(['IN','OUT']), amount: money, method,
  purpose: z.enum(['SETTLEMENT','REFUND']).default('SETTLEMENT'),
  allocations: z.array(z.object({ documentId: id, amount: money })).max(100).default([]),
});
export const expense = z.object({
  ...finance, title: name, category: name, vendor: text().default(''), accountId: optionalId, partyId: optionalId,
  amount: money, gst: money.default('0'), eligible: z.boolean().default(false), method,
  attachment: z.object({ filename: text(180).min(1), data: z.string().max(2800000) }).optional(),
});
export const transfer = z.object({ ...finance, from: id, to: id, amount: money, method });
export const adjustment = z.object({ ...finance, direction: z.enum(['IN','OUT']), quantity, unitCost: money });
export const correction = z.object({ date, notes: text(255).min(1) });
export const returnInput = correction.extend({
  items: z.array(z.object({ index: z.number().int().min(0).max(99), quantity })).min(1).max(100),
});
export const message = z.object({
  partyId: optionalId, phone: text(35).min(1), messageType: z.enum(['INVOICE','PURCHASE','RECEIPT','REMINDER','OUTSTANDING','KHATA','CUSTOM']),
  content: text(4000).min(1), documentId: optionalId, documentType: text(24).default(''), notes: note,
});
export const command = z.object({
  operationId: id, id, action: z.enum(['save','archive','post','reverse','return','adjust','opened','failed','sent','cancel']),
  entity: z.enum(['parties','products','accounts','sales','purchases','payments','expenses','transfers','whatsapp','preferences','categories','expense_categories']),
  version: z.number().int().positive().optional(), payload: z.unknown().default({}),
});
