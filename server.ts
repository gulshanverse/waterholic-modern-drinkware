import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  connectWaterholicLiveSession,
  createMotionReelPlan,
  generateOrEditStudioImage,
  runWaterholicChat,
  scanBottleFromCameraFrame,
  transcribeUserAudio,
} from './server/gemini.ts';
import {
  createQuickPayIntent,
  getPaymentGatewayConfig,
  processWaterholicCheckout,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  verifyStripeWebhookSignature,
} from './server/payments.ts';
import { evaluateDeliveryEstimateWithCarrier } from './server/deliveryEstimator.ts';
import { sendTransactionalEmail } from './server/email.ts';
import { sendCourierStatusSms } from './server/sms.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1) : undefined;
}

const PORT = Number(getCliArg('--port') ?? process.env.PORT) || 3000;
const HOST = getCliArg('--host') ?? process.env.HOST ?? '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  // Allow base64 image & audio payloads up to 18MB cleanly, preserving rawBody for HMAC webhook verification
  app.use(
    express.json({
      limit: '18mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // 1. Multi-turn Gemini Chatbot + Google Search Grounding + Google Maps Grounding
  app.post('/api/chat', async (req, res) => {
    try {
      const { messages, model, groundingMode, userLocation, userContext } =
        req.body ?? {};
      const result = await runWaterholicChat({
        messages,
        model,
        groundingMode,
        userLocation,
        userContext,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to reach AI Concierge.';
      console.error('[POST /api/chat] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 2. Audio Transcription (gemini-3.5-transcribe)
  app.post('/api/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body ?? {};
      const result = await transcribeUserAudio(
        String(audioBase64 ?? ''),
        String(mimeType ?? 'audio/webm')
      );
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to transcribe audio.';
      console.error('[POST /api/transcribe] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 3. Create & Edit Images (gemini-3.1-flash-lite-image)
  app.post('/api/image/studio', async (req, res) => {
    try {
      const { prompt, aspectRatio, sourceImageBase64, sourceImageMime } =
        req.body ?? {};
      const result = await generateOrEditStudioImage({
        prompt: String(prompt ?? ''),
        aspectRatio: aspectRatio ? String(aspectRatio) : '1:1',
        sourceImageBase64: sourceImageBase64
          ? String(sourceImageBase64)
          : undefined,
        sourceImageMime: sourceImageMime ? String(sourceImageMime) : undefined,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to generate image.';
      console.error('[POST /api/image/studio] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 4. Free-tier AI Motion Reel Planner (Text-to-Video & Photo-to-Video choreography + keyframe)
  app.post('/api/reel/plan', async (req, res) => {
    try {
      const {
        mode,
        prompt,
        aspectRatio,
        sourceImageBase64,
        sourceImageMime,
        enhancePhoto,
      } = req.body ?? {};
      const result = await createMotionReelPlan({
        mode: mode === 'photo-to-video' ? 'photo-to-video' : 'text-to-video',
        prompt: String(prompt ?? ''),
        aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
        sourceImageBase64: sourceImageBase64
          ? String(sourceImageBase64)
          : undefined,
        sourceImageMime: sourceImageMime ? String(sourceImageMime) : undefined,
        enhancePhoto: Boolean(enhancePhoto),
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to prepare motion reel.';
      console.error('[POST /api/reel/plan] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 4.5. AR Camera Bottle Scanner & Dimension Matcher (gemini-4-hydrogen vision)
  app.post('/api/ar-scan-bottle', async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};
      if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
        res.status(400).json({ error: 'Camera image frame is required.' });
        return;
      }
      const result = await scanBottleFromCameraFrame({
        imageBase64,
        mimeType: typeof mimeType === 'string' ? mimeType : 'image/jpeg',
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to analyze camera frame right now.';
      const isClientError =
        /unsupported|empty|exceeds|invalid|required/i.test(message);
      console.error('[POST /api/ar-scan-bottle] error:', message);
      res.status(isClientError ? 400 : 500).json({ error: message });
    }
  });

  // 4.8. Checkout Payment Capabilities, Quick Pay Intents & Server-Verified Orders
  app.get('/api/payments/config', (_req, res) => {
    res.json(getPaymentGatewayConfig());
  });

  app.post('/api/payments/quick-pay-intent', async (req, res) => {
    try {
      const intent = await createQuickPayIntent(req.body);
      res.json(intent);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to initialize Quick Pay right now.';
      console.error('[POST /api/payments/quick-pay-intent] error:', message);
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/payments/verify-razorpay', (req, res) => {
    try {
      const verification = verifyRazorpayPaymentSignature(req.body);
      if (!verification.verified) {
        res.status(400).json({ ok: false, error: 'Payment signature verification failed.' });
        return;
      }
      res.json({ ok: true, paymentId: verification.paymentId });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to verify payment signature.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/payments/checkout', async (req, res) => {
    try {
      const receipt = await processWaterholicCheckout(req.body);
      res.json(receipt);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to verify payment right now.';
      console.error('[POST /api/payments/checkout] error:', message);
      res.status(400).json({ error: message });
    }
  });

  // 4.82. Payment Webhook Listener (Stripe Stripe-Signature & Razorpay x-razorpay-signature HMAC)
  app.post('/api/payments/webhook', (req, res) => {
    try {
      const rawBody =
        (req as express.Request & { rawBody?: Buffer }).rawBody ??
        Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
      const stripeSig = String(req.headers['stripe-signature'] ?? '');
      const razorpaySig = String(req.headers['x-razorpay-signature'] ?? '');

      if (stripeSig) {
        const result = verifyStripeWebhookSignature(rawBody, stripeSig);
        if (!result.configured) {
          res.status(503).json({ received: false, error: result.reason });
          return;
        }
        if (!result.verified) {
          res.status(400).json({ received: false, error: result.reason });
          return;
        }
        const eventType = String(req.body?.type ?? 'unknown');
        const eventId = String(req.body?.id ?? '');
        console.log(`[Stripe Webhook] Verified event ${eventType} (${eventId})`);
        res.json({ received: true, provider: 'stripe', eventType, eventId });
        return;
      }

      if (razorpaySig) {
        const result = verifyRazorpayWebhookSignature(rawBody, razorpaySig);
        if (!result.configured) {
          res.status(503).json({ received: false, error: result.reason });
          return;
        }
        if (!result.verified) {
          res.status(400).json({ received: false, error: result.reason });
          return;
        }
        const eventType = String(req.body?.event ?? 'unknown');
        console.log(`[Razorpay Webhook] Verified event ${eventType}`);
        res.json({ received: true, provider: 'razorpay', eventType });
        return;
      }

      res.status(400).json({
        received: false,
        error: 'Missing stripe-signature or x-razorpay-signature header.',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Webhook processing failed.';
      console.error('[POST /api/payments/webhook] error:', message);
      res.status(400).json({ received: false, error: message });
    }
  });

  // 4.84. Transactional Email Dispatch (Resend REST API with safe dry-run fallback)
  app.post('/api/email/send', async (req, res) => {
    try {
      const result = await sendTransactionalEmail(req.body);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to send email.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  // 4.84a. Real-Time Courier SMS Status Dispatch (Twilio REST API with safe dry-run fallback)
  app.post('/api/sms/dispatch', async (req, res) => {
    try {
      const result = await sendCourierStatusSms(req.body);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to send SMS update.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  // 4.84b. Public Wishlist Deep-Link / Firebase Dynamic Links Shortener
  app.post('/api/wishlist/dynamic-link', async (req, res) => {
    try {
      const { targetUrl, title, description, imageUrl } = req.body ?? {};
      if (typeof targetUrl !== 'string' || !/^https?:\/\/.+/.test(targetUrl.trim())) {
        res.status(400).json({ ok: false, error: 'A valid HTTP(S) targetUrl is required.' });
        return;
      }
      const cleanUrl = targetUrl.trim().slice(0, 1200);
      const cleanTitle =
        typeof title === 'string' && title.trim()
          ? title.trim().slice(0, 100)
          : 'Waterholic Shared Wishlist';
      const cleanDescription =
        typeof description === 'string' && description.trim()
          ? description.trim().slice(0, 220)
          : 'Explore my curated Waterholic insulated drinkware lineup.';
      const cleanImage =
        typeof imageUrl === 'string' && /^https?:\/\/.+/.test(imageUrl.trim())
          ? imageUrl.trim().slice(0, 600)
          : undefined;

      const fdlDomain = process.env.FIREBASE_DYNAMIC_LINKS_DOMAIN?.trim().replace(/\/+$/, '');
      const fdlApiKey = process.env.FIREBASE_WEB_API_KEY?.trim();

      if (fdlDomain && fdlApiKey) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        try {
          const fdlRes = await fetch(
            `https://firebasedynamiclinks.googleapis.com/v1/shortLinks?key=${encodeURIComponent(fdlApiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                dynamicLinkInfo: {
                  domainUriPrefix: fdlDomain.startsWith('http')
                    ? fdlDomain
                    : `https://${fdlDomain}`,
                  link: cleanUrl,
                  socialMetaTagInfo: {
                    socialTitle: cleanTitle,
                    socialDescription: cleanDescription,
                    ...(cleanImage ? { socialImageLink: cleanImage } : {}),
                  },
                },
                suffix: { option: 'SHORT' },
              }),
            }
          );
          if (fdlRes.ok) {
            const fdlData = (await fdlRes.json()) as {
              shortLink?: string;
              previewLink?: string;
            };
            if (fdlData.shortLink) {
              res.json({
                ok: true,
                shortLink: fdlData.shortLink,
                previewLink: fdlData.previewLink ?? null,
                provider: 'firebase_dynamic_links',
              });
              return;
            }
          }
        } catch {
          // Fall back seamlessly to direct Firestore public deep link
        } finally {
          clearTimeout(timeout);
        }
      }

      res.json({
        ok: true,
        shortLink: cleanUrl,
        previewLink: null,
        provider: 'firestore_deep_link',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to generate wishlist link.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // 4.85. PIN Code Delivery & Local Hub / Live Carrier Availability Estimator API
  app.post('/api/delivery/estimate', async (req, res) => {
    try {
      const {
        pincode,
        productId,
        finishId,
        sizeLabel,
        countryCode,
        orderSubtotalUsd,
      } = req.body ?? {};
      if (typeof pincode !== 'string' || pincode.trim().length > 16) {
        res
          .status(400)
          .json({ error: 'Please provide a valid PIN or postal code.' });
        return;
      }
      const estimate = await evaluateDeliveryEstimateWithCarrier({
        pincode,
        productId: typeof productId === 'string' ? productId : undefined,
        finishId: typeof finishId === 'string' ? finishId : undefined,
        sizeLabel: typeof sizeLabel === 'string' ? sizeLabel : undefined,
        countryCode: typeof countryCode === 'string' ? countryCode : undefined,
        orderSubtotalUsd:
          typeof orderSubtotalUsd === 'number' ? orderSubtotalUsd : undefined,
      });
      res.json(estimate);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to check delivery availability right now.';
      console.error('[POST /api/delivery/estimate] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 4.9. Google Maps Platform Config & Server-Side Geocoding v4 Proxy
  const resolveServerMapsApiKey = () =>
    process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    '';

  app.get('/api/maps/config', (_req, res) => {
    const apiKey = resolveServerMapsApiKey();
    res.json({
      configured: Boolean(apiKey),
      apiKey,
    });
  });

  app.get('/api/maps/geocode', async (req, res) => {
    try {
      const rawAddress =
        typeof req.query.address === 'string' ? req.query.address.trim() : '';
      if (!rawAddress || rawAddress.length > 240) {
        res
          .status(400)
          .json({ error: 'A valid shipping address is required for geocoding.' });
        return;
      }

      const apiKey = resolveServerMapsApiKey();
      if (!apiKey) {
        res.status(503).json({
          error: 'Google Maps API key is not configured.',
          unconfigured: true,
        });
        return;
      }

      const geocodeUrl = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(rawAddress)}`;
      const upstream = await fetch(geocodeUrl, {
        method: 'GET',
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'results.location,results.formattedAddress,results.placeId,results.postalAddress',
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
      });

      const payload = (await upstream.json().catch(() => null)) as {
        results?: Array<{
          location?: { latitude?: number; longitude?: number };
          formattedAddress?: string;
          placeId?: string;
          postalAddress?: {
            locality?: string;
            administrativeArea?: string;
            regionCode?: string;
          };
        }>;
        error?: { code?: number; status?: string; message?: string };
      } | null;

      if (upstream.ok) {
        const first = payload?.results?.[0];
        const lat = first?.location?.latitude;
        const lng = first?.location?.longitude;
        if (typeof lat === 'number' && typeof lng === 'number') {
          res.json({
            location: { lat, lng },
            formattedAddress: first?.formattedAddress || rawAddress,
            placeId: first?.placeId || null,
            locality: first?.postalAddress?.locality || '',
            administrativeArea: first?.postalAddress?.administrativeArea || '',
            regionCode: first?.postalAddress?.regionCode || '',
          });
          return;
        }
      } else {
        const errStatus = payload?.error?.status || '';
        const errMsg = payload?.error?.message || 'Unable to geocode address.';
        const isQuota =
          upstream.status === 429 ||
          /RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|QUOTA/i.test(
            `${errStatus} ${errMsg}`
          );
        if (isQuota) {
          res.status(429).json({
            error: 'RESOURCE_EXHAUSTED',
            quotaExceeded: true,
          });
          return;
        }
      }

      // Fallback to classic Google Geocoding API so any Maps API key configuration works
      const classicUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(rawAddress)}&key=${encodeURIComponent(apiKey)}`;
      const classicUpstream = await fetch(classicUrl, { method: 'GET' });
      const classicPayload = (await classicUpstream.json().catch(() => null)) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          place_id?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
          address_components?: Array<{
            long_name?: string;
            short_name?: string;
            types?: string[];
          }>;
        }>;
      } | null;

      if (classicPayload?.status === 'OVER_QUERY_LIMIT') {
        res.status(429).json({
          error: 'RESOURCE_EXHAUSTED',
          quotaExceeded: true,
        });
        return;
      }

      const classicFirst = classicPayload?.results?.[0];
      const classicLat = classicFirst?.geometry?.location?.lat;
      const classicLng = classicFirst?.geometry?.location?.lng;
      if (
        classicPayload?.status === 'OK' &&
        classicFirst &&
        typeof classicLat === 'number' &&
        typeof classicLng === 'number'
      ) {
        const components = classicFirst.address_components ?? [];
        const findComp = (type: string, short = false) => {
          const found = components.find((c) => c.types?.includes(type));
          return (short ? found?.short_name : found?.long_name) || '';
        };

        res.json({
          location: { lat: classicLat, lng: classicLng },
          formattedAddress: classicFirst.formatted_address || rawAddress,
          placeId: classicFirst.place_id || null,
          locality: findComp('locality') || findComp('sublocality'),
          administrativeArea: findComp('administrative_area_level_1'),
          regionCode: findComp('country', true),
        });
        return;
      }

      res.status(404).json({
        error:
          classicPayload?.error_message ||
          payload?.error?.message ||
          'No map location found for this address.',
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to resolve delivery map coordinates.';
      console.error('[GET /api/maps/geocode] error:', message);
      res.status(500).json({ error: message });
    }
  });

  // 5. Real-Time Voice Conversations WebSocket Bridge (gemini-3.8-live)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(
      request.url || '/',
      `http://${request.headers.host || 'localhost'}`
    ).pathname;

    if (pathname === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket) => {
    let closed = false;
    let session: Awaited<ReturnType<typeof connectWaterholicLiveSession>> | null =
      null;

    const safeSend = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      session = await connectWaterholicLiveSession({
        onAudio: (audio) => safeSend({ type: 'audio', audio }),
        onInterrupted: () => safeSend({ type: 'interrupted' }),
        onInputTranscript: (text) => safeSend({ type: 'inputTranscript', text }),
        onOutputTranscript: (text) =>
          safeSend({ type: 'outputTranscript', text }),
        onError: (err) => {
          const msg =
            err instanceof Error ? err.message : 'Live voice connection error.';
          safeSend({ type: 'error', message: msg });
        },
        onClose: () => {
          safeSend({ type: 'closed' });
        },
      });
      safeSend({ type: 'ready' });
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Could not initialize real-time voice session.';
      safeSend({ type: 'error', message: msg });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
        };
        if (msg.audio) {
          session.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.text) {
          session.sendRealtimeInput({ text: msg.text.slice(0, 1000) });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    });
  });

  // Mount Vite middleware in development, static dist in production
  let viteServer: { close: () => Promise<void> } | null = null;
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.on('error', (err) => {
    console.error('[Waterholic server] HTTP error:', err);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Waterholic full-stack server running on http://${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    try {
      wss.close();
      if (viteServer) await viteServer.close();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    } catch {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Failed to start Waterholic server:', err);
  process.exit(1);
});
