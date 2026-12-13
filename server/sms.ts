export interface CourierSmsDispatchRequest {
  to: string;
  orderNumber: string;
  courierName?: string;
  stageLabel?: string;
  etaLabel?: string;
}

export interface CourierSmsDispatchResult {
  ok: boolean;
  sent: boolean;
  configured: boolean;
  mode: 'live_twilio' | 'dry_run';
  to: string;
  messageBody: string;
  providerId?: string;
  error?: string;
}

const PHONE_REGEX = /^[+]?[0-9()\-\s.]{7,24}$/;

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function normalizePhoneForSms(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return '';
  return hasPlus ? `+${digits}` : digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

function buildCourierSmsBody(req: CourierSmsDispatchRequest): string {
  const orderNumber = cleanText(req.orderNumber, 40) || 'WH-ORDER';
  const courier = cleanText(req.courierName, 60) || 'your Waterholic courier';
  const stage = cleanText(req.stageLabel, 40) || 'In Transit';
  const eta = cleanText(req.etaLabel, 40);
  const etaPart = eta ? ` ETA ${eta}.` : '';
  return `Waterholic #${orderNumber}: ${stage} with ${courier}.${etaPart} Live SMS alerts active — reply STOP to opt out.`;
}

export async function sendCourierStatusSms(
  rawBody: unknown
): Promise<CourierSmsDispatchResult> {
  if (!rawBody || typeof rawBody !== 'object') {
    throw new Error('Invalid SMS dispatch payload.');
  }
  const body = rawBody as Partial<CourierSmsDispatchRequest>;
  const rawPhone = cleanText(body.to, 32);
  if (!PHONE_REGEX.test(rawPhone)) {
    throw new Error('A valid mobile phone number is required for SMS status updates.');
  }
  const normalizedPhone = normalizePhoneForSms(rawPhone);
  if (!normalizedPhone) {
    throw new Error('Please enter a valid 7-15 digit mobile phone number.');
  }

  const orderNumber = cleanText(body.orderNumber, 40);
  if (!orderNumber) {
    throw new Error('Order number is required for SMS status updates.');
  }

  const messageBody = buildCourierSmsBody({
    to: normalizedPhone,
    orderNumber,
    courierName: body.courierName,
    stageLabel: body.stageLabel,
    etaLabel: body.etaLabel,
  });

  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const fromNumber = process.env.TWILIO_FROM_NUMBER?.trim();

  if (!accountSid || !authToken || !fromNumber) {
    return {
      ok: true,
      sent: false,
      configured: false,
      mode: 'dry_run',
      to: normalizedPhone,
      messageBody,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const form = new URLSearchParams({
      To: normalizedPhone,
      From: fromNumber,
      Body: messageBody,
    });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: controller.signal,
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        sent: false,
        configured: true,
        mode: 'live_twilio',
        to: normalizedPhone,
        messageBody,
        error: data.message || `SMS provider returned HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      sent: true,
      configured: true,
      mode: 'live_twilio',
      to: normalizedPhone,
      messageBody,
      providerId: data.sid,
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      configured: true,
      mode: 'live_twilio',
      to: normalizedPhone,
      messageBody,
      error: err instanceof Error ? err.message : 'SMS dispatch failed.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
