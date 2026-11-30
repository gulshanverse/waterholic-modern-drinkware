import type { OrderRecord, PaymentMethodId } from '../types/profile';

export type CardBrand = 'Visa' | 'Mastercard' | 'RuPay' | 'Amex' | 'Card';

export function stripDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function detectCardBrand(rawNumber: string): CardBrand {
  const digits = stripDigits(rawNumber);
  if (!digits) return 'Card';
  if (/^4/.test(digits)) return 'Visa';
  if (/^(34|37)/.test(digits)) return 'Amex';
  if (/^(60|6521|6522|81|82|508)/.test(digits)) return 'RuPay';
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(digits)) {
    return 'Mastercard';
  }
  return 'Card';
}

export function formatCardNumber(rawNumber: string): string {
  const digits = stripDigits(rawNumber).slice(0, 16);
  return digits.replace(/(.{4})/g, '$1 ').trim();
}

export function formatCardExpiry(raw: string): string {
  const digits = stripDigits(raw).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function validateLuhn(rawNumber: string): boolean {
  const digits = stripDigits(rawNumber);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = parseInt(digits[i], 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function validateCardExpiry(mmYY: string): boolean {
  const match = /^(\d{2})\/(\d{2})$/.exec(mmYY.trim());
  if (!match) return false;
  const month = parseInt(match[1], 10);
  const year = 2000 + parseInt(match[2], 10);
  if (month < 1 || month > 12) return false;
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return year > currentYear || (year === currentYear && month >= currentMonth);
}

export function validateUpiId(vpa: string): boolean {
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(vpa.trim());
}

export function buildUpiPaymentUri(params: {
  amountInr: number;
  orderRef: string;
}): string {
  const amt = Math.max(1, Math.round(params.amountInr)).toFixed(2);
  const note = encodeURIComponent(`Waterholic Order ${params.orderRef}`);
  return `upi://pay?pa=waterholic.store@okaxis&pn=Waterholic&am=${amt}&cu=INR&tn=${note}`;
}

export function getPaymentMethodLabel(
  method: PaymentMethodId,
  summary?: string
): string {
  if (summary && summary.trim()) return summary.trim();
  switch (method) {
    case 'upi':
      return 'UPI Instant Pay';
    case 'netbanking':
      return 'Net Banking / Wallet';
    case 'cod':
      return 'Cash on Delivery';
    case 'card':
    default:
      return 'Card Paid';
  }
}

/**
 * Generates and downloads a crisp Waterholic branded payment receipt / invoice PNG
 * using HTML5 Canvas (safe in sandboxed iframes without window.open or document.write).
 */
export function downloadOrderInvoicePng(
  order: OrderRecord,
  formatPrice: (usdAmount: number) => string
) {
  if (typeof document === 'undefined') return;
  const width = 960;
  const itemRows = Math.min(8, order.items.length);
  const height = 980 + itemRows * 66;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  ctx.fillStyle = '#f8fbfe';
  ctx.fillRect(0, 0, width, height);

  // Header band
  const headGrad = ctx.createLinearGradient(0, 0, width, 180);
  headGrad.addColorStop(0, '#071828');
  headGrad.addColorStop(1, '#0d3152');
  ctx.fillStyle = headGrad;
  ctx.fillRect(0, 0, width, 190);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '700 16px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('OFFICIAL TAX INVOICE & PAYMENT RECEIPT', 56, 62);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 38px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('WATERHOLIC', 56, 114);

  ctx.fillStyle = 'rgba(226, 242, 255, 0.8)';
  ctx.font = '500 17px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('Architectural Hydration · Verified Dispatch', 56, 150);

  // Right-aligned Order Number & Date
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 26px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(`Order #${order.orderNumber}`, width - 56, 92);
  ctx.fillStyle = '#bae6fd';
  ctx.font = '500 16px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(order.date, width - 56, 124);
  if (order.transactionId) {
    ctx.fillStyle = 'rgba(226, 242, 255, 0.78)';
    ctx.font = '600 14px monospace';
    ctx.fillText(`REF: ${order.transactionId}`, width - 56, 152);
  }
  ctx.textAlign = 'left';

  // Customer & Payment Info Cards
  const drawCard = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d8e6f2';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.fill();
    ctx.stroke();
  };

  drawCard(56, 224, 412, 168);
  drawCard(492, 224, 412, 168);

  ctx.fillStyle = '#0284c7';
  ctx.font = '700 13px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('BILLED & SHIPPED TO', 80, 258);
  ctx.fillStyle = '#0a2239';
  ctx.font = '700 20px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(order.customerName.slice(0, 34), 80, 290);
  ctx.fillStyle = '#475569';
  ctx.font = '500 15px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(order.contact.slice(0, 42), 80, 318);
  ctx.fillText(order.address.slice(0, 46), 80, 346);
  if (order.address.length > 46) {
    ctx.fillText(order.address.slice(46, 92), 80, 368);
  }

  ctx.fillStyle = '#0284c7';
  ctx.font = '700 13px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('PAYMENT & FULFILLMENT', 516, 258);
  ctx.fillStyle = '#0a2239';
  ctx.font = '700 20px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    getPaymentMethodLabel(order.paymentMethod, order.paymentSummary).slice(0, 34),
    516,
    290
  );
  ctx.fillStyle = order.paymentMethod === 'cod' ? '#b45309' : '#047857';
  ctx.font = '700 15px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    order.paymentMethod === 'cod'
      ? 'STATUS: PAY ON DELIVERY CONFIRMED'
      : 'STATUS: PAYMENT VERIFIED & PAID',
    516,
    320
  );
  ctx.fillStyle = '#475569';
  ctx.font = '500 15px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    order.deliverySpeed === 'priority'
      ? 'Dispatch: Priority Air Express (1-2 days)'
      : 'Dispatch: Carbon-Neutral Express (3-5 days)',
    516,
    350
  );

  // Line items table
  let y = 434;
  ctx.fillStyle = '#0a2239';
  ctx.font = '700 14px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('ITEM', 56, y);
  ctx.textAlign = 'right';
  ctx.fillText('QTY', width - 210, y);
  ctx.fillText('AMOUNT', width - 56, y);
  ctx.textAlign = 'left';

  y += 14;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(56, y);
  ctx.lineTo(width - 56, y);
  ctx.stroke();

  y += 34;
  order.items.slice(0, 8).forEach((item) => {
    const wrapFee =
      item.gift?.enabled && item.gift.giftWrap
        ? (item.gift.wrapFee || 2) * item.qty
        : 0;
    const lineTotal = item.price * item.qty + wrapFee;
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 18px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(item.name.slice(0, 44), 56, y);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 14px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(`${item.finishName} · ${item.sizeLabel}`.slice(0, 56), 56, y + 22);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = '600 17px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(`×${item.qty}`, width - 210, y + 4);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 18px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(formatPrice(lineTotal), width - 56, y + 4);
    ctx.textAlign = 'left';

    y += 52;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(56, y - 10);
    ctx.lineTo(width - 56, y - 10);
    ctx.stroke();
    y += 14;
  });

  // Totals box
  const boxY = Math.max(y + 12, height - 300);
  drawCard(470, boxY, width - 526, 210);
  let ty = boxY + 40;
  const drawTotalRow = (label: string, val: string, bold = false, color = '#0a2239') => {
    ctx.fillStyle = bold ? '#0a2239' : '#475569';
    ctx.font = `${bold ? 700 : 500} ${bold ? 22 : 16}px "Plus Jakarta Sans", -apple-system, sans-serif`;
    ctx.fillText(label, 498, ty);
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.font = `${bold ? 800 : 600} ${bold ? 24 : 16}px "Plus Jakarta Sans", -apple-system, sans-serif`;
    ctx.fillText(val, width - 84, ty);
    ctx.textAlign = 'left';
    ty += bold ? 36 : 30;
  };

  drawTotalRow('Subtotal', formatPrice(order.subtotal));
  if (order.discountAmount > 0) {
    drawTotalRow(
      order.discountLabel ? order.discountLabel.slice(0, 22) : 'Discount',
      `-${formatPrice(order.discountAmount)}`,
      false,
      '#047857'
    );
  }
  if ((order.giftWrapTotal ?? 0) > 0) {
    drawTotalRow('Gift Wrapping', `+${formatPrice(order.giftWrapTotal ?? 0)}`);
  }
  drawTotalRow(
    'Shipping',
    order.shippingCost === 0 ? 'Free' : formatPrice(order.shippingCost)
  );
  ty += 6;
  drawTotalRow('Total Paid', formatPrice(order.total), true, '#0284c7');

  // Footer note
  ctx.fillStyle = '#64748b';
  ctx.font = '500 14px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    'Covered by Waterholic Lifetime Thermal Guarantee & 30-Day Field Trial.',
    56,
    height - 38
  );

  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = `waterholic-invoice-${order.orderNumber.toLowerCase()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
