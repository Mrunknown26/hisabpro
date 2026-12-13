export function scaled(value, places) {
  const raw = String(value);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw.startsWith('.') ? '0' + raw : raw);
  if (!match || (match[2]?.length ?? 0) > places) throw Error('Invalid decimal');
  return BigInt(match[1] + (match[2] || '').padEnd(places, '0'));
}

export const minor = value => scaled(value, 2);
export const units = value => scaled(value, 3);
export const abs = value => value < 0n ? -value : value;
export function divide(value, divisor) {
  if (divisor <= 0n) throw Error('Invalid divisor');
  return (value < 0n ? -1n : 1n) * ((abs(value) + divisor / 2n) / divisor);
}
export const sum = values => values.reduce((total, value) => total + value, 0n);

export function decimal(value, places = 2) {
  const integer = BigInt(value);
  const digits = abs(integer).toString().padStart(places + 1, '0');
  return (integer < 0n ? '-' : '') + digits.slice(0, -places) + '.' + digits.slice(-places);
}

export function allocate(total, weights) {
  const denominator = sum(weights);
  if (!denominator) return weights.map(() => 0n);
  let running = 0n;
  let delivered = 0n;
  return weights.map(weight => {
    running += weight;
    const through = divide(total * running, denominator);
    const part = through - delivered;
    delivered = through;
    return part;
  });
}

export const totalKeys = ['subtotal','lineDiscount','billDiscount','taxable','cgst','sgst','igst','tax','total','roundOff'];
export function totals(items) {
  return Object.fromEntries(totalKeys.map(key => [key, sum(items.map(item => BigInt(item[key] || 0))).toString()]));
}

export function calculateDocument(items, billDiscount, intra, round) {
  const bases = items.map(item => {
    const quantity = units(item.quantity);
    const rate = minor(item.rate);
    const discount = minor(item.discount);
    if (quantity <= 0n || rate > 10000n || (item.discountType === 'PERCENT' && discount > 10000n)) {
      throw Error('Check quantity, GST rate and discount percentage');
    }
    const subtotal = divide(minor(item.price) * quantity, 1000n);
    const lineDiscount = item.discountType === 'PERCENT' ? divide(subtotal * discount, 10000n) : discount;
    if (lineDiscount > subtotal) throw Error('Item discount exceeds item subtotal');
    return { subtotal, lineDiscount, net: subtotal - lineDiscount, rate: item.taxClass === 'TAXABLE' ? rate : 0n };
  });
  const discount = minor(billDiscount);
  if (discount > sum(bases.map(base => base.net))) throw Error('Invoice discount exceeds subtotal');
  const shares = allocate(discount, bases.map(base => base.net));
  const lines = items.map((item, index) => {
    const { subtotal, lineDiscount, net, rate } = bases[index];
    const billDiscount = shares[index];
    const gross = net - billDiscount;
    const taxable = item.inclusive ? divide(gross * 10000n, 10000n + rate) : gross;
    const tax = item.inclusive ? gross - taxable : divide(taxable * rate, 10000n);
    const cgst = intra ? (tax + 1n) / 2n : 0n;
    const sgst = intra ? tax - cgst : 0n;
    const igst = intra ? 0n : tax;
    return { ...item, ...Object.fromEntries(Object.entries({
      subtotal, lineDiscount, billDiscount, taxable, cgst, sgst, igst, tax, total: taxable + tax,
    }).map(([key, value]) => [key, String(value)])) };
  });
  const result = totals(lines);
  const amount = BigInt(result.total);
  if (round) {
    const rounded = divide(amount, 100n) * 100n;
    result.roundOff = String(rounded - amount);
    result.total = String(rounded);
  }
  return { items: lines, totals: result };
}

export function phoneNumber(input) {
  let phone = input.trim().replace(/[\s()-]/g, '');
  const international = /^(\+|00)/.test(phone);
  phone = phone.replace(/^(\+|00)/, '');
  if (!international && /^0?[6-9]\d{9}$/.test(phone)) phone = '91' + phone.slice(-10);
  if (!/^[1-9]\d{7,14}$/.test(phone) || (!international && phone.length === 10)) {
    throw Error('Enter an Indian mobile number or include the country code');
  }
  return phone;
}

export const whatsappUrl = (phone, content) => 'https://wa.me/' + phoneNumber(phone) + '?text=' + encodeURIComponent(content);
export const businessDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const small = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
const tens = 'Zero Ten Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
function underThousand(value) {
  const n = Number(value);
  if (n < 20) return small[n];
  const remainder = n % (n < 100 ? 10 : 100);
  const prefix = n < 100 ? tens[Math.floor(n / 10)] : small[Math.floor(n / 100)] + ' Hundred';
  return prefix + (remainder ? ' ' + underThousand(remainder) : '');
}

function indianWords(value) {
  for (const [size, label] of [[10000000n,'Crore'],[100000n,'Lakh'],[1000n,'Thousand']]) {
    if (value >= size) {
      const remainder = value % size;
      return indianWords(value / size) + ' ' + label + (remainder ? ' ' + indianWords(remainder) : '');
    }
  }
  return underThousand(value);
}

export function amountInWords(value) {
  const amount = BigInt(value);
  const paise = abs(amount) % 100n;
  return (amount < 0n ? 'Minus ' : '') + 'Rupees ' + indianWords(abs(amount) / 100n)
    + (paise ? ' and ' + underThousand(paise) + ' Paise' : '') + ' Only';
}
