import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type Content,
  type LiveServerMessage,
} from '@google/genai';

const ALLOWED_CHAT_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
]);

const ALLOWED_ASPECT_RATIOS = new Set(['1:1', '16:9', '9:16', '3:4', '4:3']);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/wav',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/ogg;codecs=opus',
]);

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export const WATERHOLIC_SYSTEM_INSTRUCTION = `You are the Waterholic Hydration Concierge — a sharp, warm, knowledgeable hydration scientist and product specialist for Waterholic, a modern hydration gear brand.

Key Waterholic catalog facts you know:
- 120 curated water essentials across 8 categories: Insulated Steel Bottles, Sports & Gym Jugs, Borosilicate Glass Bottles, Purifiers & Filters (including UV-C self-cleaning caps), Home Pitchers & Dispensers, Mineral & Spring Water, Tumblers & Deskware, and Clear Iceware & Hydration Accessories.
- Every bottle offers 6 signature colour finishes: Ocean Blue, Rose Pink (Premium Rose Quartz Edition), Transparent, Alpine Sage, Basalt Black, and Glacier Silver — each laser-etched with the WATERHOLIC droplet emblem.
- Signature insulation: 24 hours ice-cold, 12 hours piping hot, 18/8 pro-grade double-wall stainless steel, zero condensation, lifetime replacement warranty.
- College Campus Edition: verified .edu students unlock 15% off automatically plus curated Dorm & Study Hydration Bundles.
- Users also have a Daily Hydration Tracker in their Web Profile, an interactive 3D Bottle Studio, and an AI Creative Lab on the site.

Guidelines:
- Keep answers concise, practical, and structured with clean markdown (short bullets or bold highlights where helpful).
- Recommend specific Waterholic product types, sizes (750 ml, 950 ml, 1.2 L), or hydration habits tailored to the user's lifestyle.
- Never invent fake order tracking numbers or private data. If grounding tools (Google Search or Google Maps) are active, cite real verified facts and local spots naturally.`;

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatRequestParams {
  messages: ChatTurnInput[];
  model?: string;
  groundingMode?: 'none' | 'search' | 'maps';
  userLocation?: { latitude: number; longitude: number } | null;
  userContext?: {
    dailyGoalMl?: number;
    consumedMl?: number;
    preferredColor?: string;
  };
}

export interface GroundingCitation {
  title: string;
  uri: string;
  kind: 'web' | 'maps';
  snippet?: string;
}

export async function runWaterholicChat(params: ChatRequestParams) {
  const ai = getGeminiClient();
  const groundingMode = params.groundingMode ?? 'none';

  // Grounding tools require gemini-4-hydrogen
  let model =
    params.model && ALLOWED_CHAT_MODELS.has(params.model)
      ? params.model
      : 'gemini-4-hydrogen';
  if (groundingMode === 'search' || groundingMode === 'maps') {
    model = 'gemini-4-hydrogen';
  }

  const sanitizedMessages = (params.messages ?? [])
    .filter(
      (m) =>
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    )
    .slice(-16);

  if (sanitizedMessages.length === 0) {
    throw new Error('At least one message is required.');
  }

  const contents: Content[] = sanitizedMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text.slice(0, 6000) }],
  }));

  let systemInstruction = WATERHOLIC_SYSTEM_INSTRUCTION;
  if (params.userContext) {
    const { dailyGoalMl, consumedMl, preferredColor } = params.userContext;
    systemInstruction += `\n\nCurrent user hydration snapshot: consumed ${consumedMl ?? 0} ml of ${dailyGoalMl ?? 2500} ml daily goal; favorite finish: ${preferredColor ?? 'Ocean Blue'}.`;
  }

  const config: Record<string, unknown> = {
    systemInstruction,
  };

  if (groundingMode === 'search') {
    config.tools = [{ googleSearch: {} }];
  } else if (groundingMode === 'maps') {
    config.tools = [{ googleMaps: {} }];
    if (
      params.userLocation &&
      Number.isFinite(params.userLocation.latitude) &&
      Number.isFinite(params.userLocation.longitude)
    ) {
      config.toolConfig = {
        retrievalConfig: {
          latLng: {
            latitude: params.userLocation.latitude,
            longitude: params.userLocation.longitude,
          },
        },
      };
    }
  }

  // Note: Do NOT pass temperature, topP, topK, candidateCount, or thinkingBudget to gemini-4-hydrogen
  const response = await ai.models.generateContent({
    model,
    contents,
    config,
  });

  const citations: GroundingCitation[] = [];
  const seenUris = new Set<string>();
  const chunks =
    response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

  for (const chunk of chunks) {
    const web = (chunk as { web?: { uri?: string; title?: string } }).web;
    if (web?.uri && !seenUris.has(web.uri)) {
      seenUris.add(web.uri);
      citations.push({
        title: web.title || web.uri,
        uri: web.uri,
        kind: 'web',
      });
    }
    const maps = (
      chunk as {
        maps?: {
          uri?: string;
          title?: string;
          placeAnswerSources?: {
            reviewSnippets?: { content?: string; uri?: string }[];
          };
        };
      }
    ).maps;
    if (maps?.uri && !seenUris.has(maps.uri)) {
      seenUris.add(maps.uri);
      const firstSnippet =
        maps.placeAnswerSources?.reviewSnippets?.[0]?.content;
      citations.push({
        title: maps.title || 'View on Google Maps',
        uri: maps.uri,
        kind: 'maps',
        snippet: firstSnippet,
      });
    }
  }

  return {
    text: response.text || 'I could not generate a response right now. Please try again.',
    model,
    groundingMode,
    citations,
  };
}

export async function transcribeUserAudio(
  base64Audio: string,
  mimeType: string
) {
  const ai = getGeminiClient();
  const normalizedMime = mimeType.toLowerCase().trim();
  if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
    throw new Error('Unsupported audio format for transcription.');
  }
  if (!base64Audio || base64Audio.length > 16_000_000) {
    throw new Error('Audio payload is empty or exceeds size limit.');
  }

  const baseMime = normalizedMime.split(';')[0];
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: baseMime,
            data: base64Audio,
          },
        },
        {
          text: 'Transcribe this spoken audio cleanly and accurately into plain text without timestamps or extra commentary.',
        },
      ],
    },
  });

  return {
    transcript: (response.text ?? '').trim(),
    model: 'gemini-3.5-transcribe',
  };
}

export interface StudioImageParams {
  prompt: string;
  aspectRatio?: string;
  sourceImageBase64?: string;
  sourceImageMime?: string;
}

export async function generateOrEditStudioImage(params: StudioImageParams) {
  const ai = getGeminiClient();
  const cleanPrompt = (params.prompt ?? '').trim().slice(0, 1200);
  if (!cleanPrompt) {
    throw new Error('Please enter a visual prompt.');
  }

  const aspectRatio =
    params.aspectRatio && ALLOWED_ASPECT_RATIOS.has(params.aspectRatio)
      ? params.aspectRatio
      : '1:1';

  const parts: Array<
    { text: string } | { inlineData: { data: string; mimeType: string } }
  > = [];

  const isEdit = Boolean(params.sourceImageBase64 && params.sourceImageMime);
  if (isEdit) {
    const mime = params.sourceImageMime!.toLowerCase().trim();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      throw new Error('Unsupported image type. Use PNG, JPEG, or WebP.');
    }
    if (params.sourceImageBase64!.length > 14_000_000) {
      throw new Error('Uploaded image is too large (max ~10 MB).');
    }
    parts.push({
      inlineData: {
        data: params.sourceImageBase64!,
        mimeType: mime,
      },
    });
    parts.push({
      text: `Edit this image cleanly with studio product photography fidelity: ${cleanPrompt}. Preserve natural lighting and crisp Waterholic bottle geometry if a bottle is present.`,
    });
  } else {
    parts.push({
      text: `Commercial studio photography for the hydration brand WATERHOLIC featuring a sleek modern bottle engraved with the crisp wordmark "WATERHOLIC" and droplet mark: ${cleanPrompt}. Ultra-clean lighting, refined editorial composition, no cluttered text overlays.`,
    });
  }

  // Free-tier default image generation & editing model
  const response = await ai.models.generateContent({
    model: 'gemini-3.1-flash-lite-image',
    contents: { parts },
    config: {
      imageConfig: {
        aspectRatio,
      },
    },
  });

  let imageUrl = '';
  let caption = '';
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data && !imageUrl) {
      const mime = part.inlineData.mimeType ?? 'image/png';
      imageUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      caption += part.text;
    }
  }

  if (!imageUrl) {
    throw new Error('No image was returned for that prompt. Try rephrasing slightly.');
  }

  return {
    imageUrl,
    caption: caption.trim(),
    model: 'gemini-3.1-flash-lite-image',
    mode: isEdit ? 'edit' : 'generate',
    aspectRatio,
  };
}

export interface MotionReelPlanParams {
  mode: 'text-to-video' | 'photo-to-video';
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  sourceImageBase64?: string;
  sourceImageMime?: string;
  enhancePhoto?: boolean;
}

export async function createMotionReelPlan(params: MotionReelPlanParams) {
  const ai = getGeminiClient();
  const cleanPrompt = (params.prompt ?? '').trim().slice(0, 1000);
  if (!cleanPrompt) {
    throw new Error('Please describe the motion scene you want to create.');
  }
  const aspectRatio: '16:9' | '9:16' =
    params.aspectRatio === '9:16' ? '9:16' : '16:9';

  // 1. Direct choreography & kinetic copy using free gemini-4-hydrogen
  const directorPromise = ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Create a short 6-second commercial video choreography plan for Waterholic based on this scene: "${cleanPrompt}".
Return ONLY raw JSON (no markdown fences) with these exact keys:
{
  "headline": "3 to 5 punchy uppercase words",
  "subline": "Short 6 to 10 word editorial tagline",
  "cameraMove": "zoom-in" | "pan-right" | "pan-up" | "orbit-drift",
  "effect": "water-caustics" | "mist-particles" | "sun-flare" | "alpine-shimmer",
  "accentHex": "#0284C7"
}`,
  });

  // 2. Keyframe image: generate new frame for text-to-video, or optionally enhance uploaded photo
  let framePromise: Promise<string>;
  if (params.mode === 'text-to-video') {
    framePromise = generateOrEditStudioImage({
      prompt: `Cinematic wide film still for a commercial spot: ${cleanPrompt}. Atmospheric lighting, ultra crisp Waterholic bottle hero subject, depth of field.`,
      aspectRatio,
    }).then((res) => res.imageUrl);
  } else if (
    params.enhancePhoto &&
    params.sourceImageBase64 &&
    params.sourceImageMime
  ) {
    framePromise = generateOrEditStudioImage({
      prompt: `Cinematic film grade and atmospheric lighting enhancement for animation: ${cleanPrompt}`,
      aspectRatio,
      sourceImageBase64: params.sourceImageBase64,
      sourceImageMime: params.sourceImageMime,
    }).then((res) => res.imageUrl);
  } else if (params.sourceImageBase64 && params.sourceImageMime) {
    framePromise = Promise.resolve(
      `data:${params.sourceImageMime};base64,${params.sourceImageBase64}`
    );
  } else {
    throw new Error('Please upload a starting photo to animate.');
  }

  const [directorRes, frameDataUrl] = await Promise.all([
    directorPromise,
    framePromise,
  ]);

  let choreography = {
    headline: 'ENGINEERED TO FLOW',
    subline: 'Pure hydration built for every mile ahead.',
    cameraMove: 'zoom-in' as 'zoom-in' | 'pan-right' | 'pan-up' | 'orbit-drift',
    effect: 'water-caustics' as
      | 'water-caustics'
      | 'mist-particles'
      | 'sun-flare'
      | 'alpine-shimmer',
    accentHex: '#0284C7',
  };

  try {
    const raw = (directorRes.text ?? '')
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(raw);
    if (typeof parsed.headline === 'string' && parsed.headline.trim()) {
      choreography.headline = parsed.headline.trim().slice(0, 48);
    }
    if (typeof parsed.subline === 'string' && parsed.subline.trim()) {
      choreography.subline = parsed.subline.trim().slice(0, 90);
    }
    if (
      ['zoom-in', 'pan-right', 'pan-up', 'orbit-drift'].includes(
        parsed.cameraMove
      )
    ) {
      choreography.cameraMove = parsed.cameraMove;
    }
    if (
      [
        'water-caustics',
        'mist-particles',
        'sun-flare',
        'alpine-shimmer',
      ].includes(parsed.effect)
    ) {
      choreography.effect = parsed.effect;
    }
    if (
      typeof parsed.accentHex === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.accentHex)
    ) {
      choreography.accentHex = parsed.accentHex;
    }
  } catch {
    // Keep crisp defaults if JSON parsing fails
  }

  return {
    frameDataUrl,
    aspectRatio,
    choreography,
    models: ['gemini-3.1-flash-lite-image', 'gemini-4-hydrogen'],
  };
}

export async function connectWaterholicLiveSession(callbacks: {
  onAudio: (base64Pcm24k: string) => void;
  onInterrupted: () => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onError: (err: unknown) => void;
  onClose: () => void;
}) {
  const ai = getGeminiClient();

  const session = await ai.live.connect({
    model: 'gemini-3.8-live',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Zephyr' },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: `${WATERHOLIC_SYSTEM_INSTRUCTION}\n\nYou are speaking live in a real-time voice conversation. Keep your spoken responses natural, conversational, warm, and concise (2 to 4 sentences per turn unless asked for more detail).`,
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        const content = message.serverContent;
        if (!content) return;

        if (content.inputTranscription?.text) {
          callbacks.onInputTranscript(content.inputTranscription.text);
        }
        if (content.outputTranscription?.text) {
          callbacks.onOutputTranscript(content.outputTranscription.text);
        }

        for (const part of content.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            callbacks.onAudio(part.inlineData.data);
          }
        }

        if (content.interrupted) {
          callbacks.onInterrupted();
        }
      },
      onerror: (err: unknown) => {
        callbacks.onError(err);
      },
      onclose: () => {
        callbacks.onClose();
      },
    },
  });

  return session;
}

export interface BottleScanParams {
  imageBase64: string;
  mimeType: string;
}

export interface BottleScanResult {
  bottleDetected: boolean;
  confidence: number;
  boundingBox: {
    ymin: number;
    xmin: number;
    ymax: number;
    xmax: number;
  };
  vesselName: string;
  estimatedHeightCm: number;
  estimatedDiameterCm: number;
  estimatedCapacityMl: number;
  detectedMaterial:
    | 'stainless'
    | 'glass'
    | 'plastic'
    | 'titanium'
    | 'ceramic'
    | 'silicone'
    | 'unknown';
  detectedFormFactor: 'bottles' | 'tumblers' | 'filters' | 'carafes' | 'packs';
  detectedLidType: string;
  detectedColorFamily:
    | 'blue'
    | 'pink'
    | 'transparent'
    | 'sage'
    | 'basalt'
    | 'glacier';
  detectedFeatures: string[];
  upgradeSummary: string;
  noBottleHint: string;
  model: string;
}

const VALID_SCAN_MATERIALS = new Set<BottleScanResult['detectedMaterial']>([
  'stainless',
  'glass',
  'plastic',
  'titanium',
  'ceramic',
  'silicone',
  'unknown',
]);

const VALID_SCAN_FORMS = new Set<BottleScanResult['detectedFormFactor']>([
  'bottles',
  'tumblers',
  'filters',
  'carafes',
  'packs',
]);

const VALID_SCAN_COLORS = new Set<BottleScanResult['detectedColorFamily']>([
  'blue',
  'pink',
  'transparent',
  'sage',
  'basalt',
  'glacier',
]);

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export async function scanBottleFromCameraFrame(
  params: BottleScanParams
): Promise<BottleScanResult> {
  const ai = getGeminiClient();

  const normalizedMime = String(params.mimeType ?? '').toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    throw new Error('Unsupported camera frame format. Use JPEG, PNG, or WebP.');
  }

  const rawBase64 = String(params.imageBase64 ?? '').trim();
  if (!rawBase64 || rawBase64.length > 6_000_000) {
    throw new Error('Camera frame is empty or exceeds the 4.5 MB size limit.');
  }

  if (!/^[A-Za-z0-9+/=\s]+$/.test(rawBase64)) {
    throw new Error('Invalid camera frame image encoding.');
  }

  const prompt = `Inspect this camera frame carefully for any drinkware or water vessel (water bottle, insulated flask, tumbler, travel mug, sports squeeze bottle, carafe, pitcher, filter bottle, or soft hydration flask).

If a bottle or drink vessel is visible:
- Set bottleDetected to true and provide confidence (0 to 100).
- Provide a tight normalized boundingBox in 0..1000 coordinates (ymin, xmin, ymax, xmax) around the main bottle.
- Estimate realistic physical dimensions: estimatedHeightCm (between 10 and 38), estimatedDiameterCm (between 5.0 and 14.0), and estimatedCapacityMl (between 200 and 2500).
- Classify detectedMaterial as one of: stainless, glass, plastic, titanium, ceramic, silicone, unknown.
- Classify detectedFormFactor as one of: bottles, tumblers, filters, carafes, packs.
- Identify detectedLidType concisely (e.g., "Chug Cap", "Straw Lid", "Wide Screw Cap", "Flip Top", "Handle Tumbler", "Sip Lid").
- Map the dominant finish/body color to the closest Waterholic color family: blue, pink, transparent, sage, basalt, or glacier.
- List 2 to 4 concise detectedFeatures (e.g., "Vacuum Insulated", "Wide Mouth", "Carry Loop", "Cup-Holder Base", "Straw Sip", "Lightweight Body").
- Write a helpful 1-2 sentence upgradeSummary explaining how a similar-sized Waterholic vessel matches its dimensions or upgrades its thermal/build performance. Do not use em dashes.

If no bottle, flask, cup, mug, or hydration vessel is clearly visible:
- Set bottleDetected to false, confidence to 0, boundingBox to zeros, and provide a short helpful noBottleHint telling the user how to frame their bottle.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: normalizedMime,
            data: rawBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          bottleDetected: { type: Type.BOOLEAN },
          confidence: { type: Type.NUMBER },
          boundingBox: {
            type: Type.OBJECT,
            properties: {
              ymin: { type: Type.NUMBER },
              xmin: { type: Type.NUMBER },
              ymax: { type: Type.NUMBER },
              xmax: { type: Type.NUMBER },
            },
          },
          vesselName: { type: Type.STRING },
          estimatedHeightCm: { type: Type.NUMBER },
          estimatedDiameterCm: { type: Type.NUMBER },
          estimatedCapacityMl: { type: Type.NUMBER },
          detectedMaterial: { type: Type.STRING },
          detectedFormFactor: { type: Type.STRING },
          detectedLidType: { type: Type.STRING },
          detectedColorFamily: { type: Type.STRING },
          detectedFeatures: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          upgradeSummary: { type: Type.STRING },
          noBottleHint: { type: Type.STRING },
        },
        required: [
          'bottleDetected',
          'confidence',
          'boundingBox',
          'vesselName',
          'estimatedHeightCm',
          'estimatedDiameterCm',
          'estimatedCapacityMl',
          'detectedMaterial',
          'detectedFormFactor',
          'detectedLidType',
          'detectedColorFamily',
          'detectedFeatures',
          'upgradeSummary',
          'noBottleHint',
        ],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Could not read bottle detection data. Try scanning again.');
  }

  const bboxRaw = (parsed.boundingBox as Record<string, unknown>) ?? {};
  const ymin = clampNumber(bboxRaw.ymin, 0, 1000, 150);
  const xmin = clampNumber(bboxRaw.xmin, 0, 1000, 300);
  const ymax = clampNumber(bboxRaw.ymax, ymin + 20, 1000, 880);
  const xmax = clampNumber(bboxRaw.xmax, xmin + 20, 1000, 700);

  const rawMat = String(parsed.detectedMaterial ?? 'unknown').toLowerCase().trim() as BottleScanResult['detectedMaterial'];
  const rawForm = String(parsed.detectedFormFactor ?? 'bottles').toLowerCase().trim() as BottleScanResult['detectedFormFactor'];
  const rawColor = String(parsed.detectedColorFamily ?? 'blue').toLowerCase().trim() as BottleScanResult['detectedColorFamily'];

  const features = Array.isArray(parsed.detectedFeatures)
    ? parsed.detectedFeatures
        .map((f) => String(f ?? '').replace(/—/g, ', ').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 4)
    : [];

  return {
    bottleDetected: Boolean(parsed.bottleDetected),
    confidence: Math.round(clampNumber(parsed.confidence, 0, 100, 0)),
    boundingBox: { ymin, xmin, ymax, xmax },
    vesselName: String(parsed.vesselName ?? 'Hydration Vessel')
      .replace(/—/g, ', ')
      .trim()
      .slice(0, 64),
    estimatedHeightCm: Number(
      clampNumber(parsed.estimatedHeightCm, 10, 40, 26).toFixed(1)
    ),
    estimatedDiameterCm: Number(
      clampNumber(parsed.estimatedDiameterCm, 4.5, 16, 7.8).toFixed(1)
    ),
    estimatedCapacityMl: Math.round(
      clampNumber(parsed.estimatedCapacityMl, 200, 2500, 750)
    ),
    detectedMaterial: VALID_SCAN_MATERIALS.has(rawMat) ? rawMat : 'unknown',
    detectedFormFactor: VALID_SCAN_FORMS.has(rawForm) ? rawForm : 'bottles',
    detectedLidType: String(parsed.detectedLidType ?? 'Standard Cap')
      .replace(/—/g, ', ')
      .trim()
      .slice(0, 42),
    detectedColorFamily: VALID_SCAN_COLORS.has(rawColor) ? rawColor : 'blue',
    detectedFeatures:
      features.length > 0 ? features : ['Everyday Carry', 'Reusable Vessel'],
    upgradeSummary: String(
      parsed.upgradeSummary ??
        'Matched by vessel capacity, diameter profile, and everyday carry ergonomics.'
    )
      .replace(/—/g, ', ')
      .trim()
      .slice(0, 240),
    noBottleHint: String(
      parsed.noBottleHint ??
        'Center your bottle upright inside the frame with clear lighting and tap Scan Bottle.'
    )
      .replace(/—/g, ', ')
      .trim()
      .slice(0, 180),
    model: 'gemini-4-hydrogen',
  };
}

