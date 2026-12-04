export type TransactionalEmailTemplate =
  | 'order_confirmation'
  | 'support_ticket'
  | 'bulk_quote'
  | 'admin_reply';

export interface TransactionalEmailRequest {
  template: TransactionalEmailTemplate;
  to: string;
  recipientName?: string;
  referenceId?: string;
  summary?: string;
  amountLabel?: string;
  detailText?: string;
}

export interface TransactionalEmailResult {
  ok: boolean;
  sent: boolean;
  configured: boolean;
  mode: 'live_resend' | 'dry_run';
  subject: string;
  providerId?: string;
  error?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_TEMPLATES = new Set<TransactionalEmailTemplate>([
  'order_confirmation',
  'support_ticket',
  'bulk_quote',
  'admin_reply',
]);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function buildEmailContent(req: TransactionalEmailRequest): {
  subject: string;
  html: string;
} {
  const name = escapeHtml(cleanText(req.recipientName, 80) || 'Waterholic Member');
  const ref = escapeHtml(cleanText(req.referenceId, 60) || 'WH-REF');
  const summary = escapeHtml(cleanText(req.summary, 240));
  const amount = escapeHtml(cleanText(req.amountLabel, 40));
  const detail = escapeHtml(cleanText(req.detailText, 600));

  let subject = `Waterholic Update · ${ref}`;
  let headline = 'Update from Waterholic';
  let bodyLine = summary || 'Thank you for choosing Waterholic insulated drinkware.';

  if (req.template === 'order_confirmation') {
    subject = `Order Confirmed (${ref}) · Waterholic`;
    headline = `Your Waterholic order ${ref} is confirmed`;
    bodyLine =
      summary ||
      'We have verified your payment and queued your vacuum-insulated gear for dispatch.';
  } else if (req.template === 'support_ticket') {
    subject = `Support Ticket Received (${ref}) · Waterholic Care`;
    headline = `We received your request (${ref})`;
    bodyLine =
      summary ||
      'Our Care & Lifetime Warranty specialists will respond within 1 business day.';
  } else if (req.template === 'bulk_quote') {
    subject = `Bulk Customizer Quote (${ref}) · Waterholic Teams`;
    headline = `Your custom bulk quote (${ref}) is in review`;
    bodyLine =
      summary ||
      'Our laser-engraving production team received your specs and tiered pricing estimate.';
  } else if (req.template === 'admin_reply') {
    subject = `Reply to Your Support Ticket (${ref}) · Waterholic Care`;
    headline = `Waterholic Care replied to ${ref}`;
    bodyLine = summary || 'Our team posted an official response to your support inquiry.';
  }

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e5e7eb;overflow:hidden;">
      <div style="background:#0b1220;color:#ffffff;padding:22px 24px;">
        <div style="font-size:12px;letter-spacing:0.14em;text-transform:uppercase;color:#38bdf8;font-weight:700;">WATERHOLIC</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;">${headline}</h1>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 14px;font-size:15px;">Hi ${name},</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#374151;">${bodyLine}</p>
        ${
          amount
            ? `<div style="padding:12px 14px;background:#f0f9ff;border-radius:10px;border:1px solid #bae6fd;margin-bottom:14px;font-size:14px;"><strong>Total / Estimate:</strong> ${amount}</div>`
            : ''
        }
        ${
          detail
            ? `<div style="padding:12px 14px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;margin-bottom:16px;font-size:14px;line-height:1.5;color:#374151;">${detail}</div>`
            : ''
        }
        <p style="margin:0;font-size:13px;color:#6b7280;">Reference: <strong>${ref}</strong> · Need help? Reply anytime via the Waterholic Support portal.</p>
      </div>
    </div>
  </body>
</html>`;

  return { subject, html };
}

export async function sendTransactionalEmail(
  rawBody: unknown
): Promise<TransactionalEmailResult> {
  if (!rawBody || typeof rawBody !== 'object') {
    throw new Error('Invalid email request payload.');
  }
  const body = rawBody as Partial<TransactionalEmailRequest>;
  const template = body.template;
  if (!template || !ALLOWED_TEMPLATES.has(template)) {
    throw new Error('Unsupported email template.');
  }

  const to = cleanText(body.to, 180).toLowerCase();
  if (!EMAIL_REGEX.test(to)) {
    throw new Error('A valid recipient email address is required.');
  }

  const { subject, html } = buildEmailContent({
    template,
    to,
    recipientName: body.recipientName,
    referenceId: body.referenceId,
    summary: body.summary,
    amountLabel: body.amountLabel,
    detailText: body.detailText,
  });

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress =
    process.env.RESEND_FROM_EMAIL?.trim() || 'Waterholic <onboarding@resend.dev>';

  if (!apiKey) {
    return {
      ok: true,
      sent: false,
      configured: false,
      mode: 'dry_run',
      subject,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [to],
        subject,
        html,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      id?: string;
      message?: string;
    } | null;

    if (!res.ok) {
      return {
        ok: false,
        sent: false,
        configured: true,
        mode: 'live_resend',
        subject,
        error: data?.message || `Resend returned status ${res.status}`,
      };
    }

    return {
      ok: true,
      sent: true,
      configured: true,
      mode: 'live_resend',
      subject,
      providerId: data?.id,
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      configured: true,
      mode: 'live_resend',
      subject,
      error: err instanceof Error ? err.message : 'Unable to reach Resend API',
    };
  } finally {
    clearTimeout(timeout);
  }
}
