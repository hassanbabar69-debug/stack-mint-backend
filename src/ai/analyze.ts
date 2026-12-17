import { GoogleGenAI, Type } from "@google/genai";

const MODEL = "gemini-2.5-flash";
let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  if (!client) {
    if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is missing");
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return client;
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e: any) {
      const busy = e?.status === 503 || e?.status === 429 || String(e?.message).includes("UNAVAILABLE");
      if (!busy || attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

export interface Issue {
  title: string;
  severity: "critical" | "warning" | "info";
  cause: string;
  fix: string;
}

export interface Analysis {
  healthScore: number;
  verdict: string;
  summary: string;
  regression: string;
  issues: Issue[];
  quickWins: string[];
  followUps: string[];
}

export interface Summary {
  isUp: boolean;
  score: number | null;
  responseTimeMs: number | null;
  apiCount: number;
  apiFailed: number;
  formCount: number;
  formFailed: number;
}

function pathOf(u?: string): string {
  try {
    return new URL(u as string).pathname;
  } catch {
    return u ?? "";
  }
}

function compact(scan: any) {
  const p = scan.perfomance;
  return {
    status: scan.status,
        protectedPages: scan.protectedPages ?? [],
    authenticated: !!scan.authenticated,
    loginFailed: !!scan.loginFailed,
    performance: p
      ? { score: p.performance, fcp: p.firstContentfulPaint, lcp: p.largestContentfulPaint, tbt: p.totalBlockingTime }
      : null,
    api: (scan.api ?? []).map((a: any) => ({ path: pathOf(a.endpoint), status: a.statusCode, ok: a.ok })),
    forms: (scan.forms ?? []).map((f: any) => ({
      page: pathOf(f.page),
      action: pathOf(f.action),
      method: f.method,
      status: f.statusCode,
      ok: f.ok,
            filledBy: f.filledBy,
      redirectedTo: f.redirectedTo,
      error: f.error,
    })),
    crawlFailed: !!scan.crawlFailed,
    lighthouseFailed: !!scan.lighthouseFailed,
  };
}

export function summarize(scan: any): Summary {
  const api = scan.api ?? [];
  const forms = scan.forms ?? [];
  const score = scan.perfomance?.performance;
  return {
    isUp: !!scan.status?.isUp,
    score: typeof score === "number" ? Math.round(score) : null,
    responseTimeMs: scan.status?.responseTimeMs ?? null,
    apiCount: api.length,
    apiFailed: api.filter((a: any) => !a.ok).length,
    formCount: forms.length,
    formFailed: forms.filter((f: any) => !f.ok).length,
  };
}

export function compare(prev: Summary, cur: Summary) {
  return {
    wasUp: prev.isUp,
    isUp: cur.isUp,
    scoreDelta: prev.score != null && cur.score != null ? cur.score - prev.score : null,
    responseTimeDeltaMs:
      prev.responseTimeMs != null && cur.responseTimeMs != null ? cur.responseTimeMs - prev.responseTimeMs : null,
    apiFailedDelta: cur.apiFailed - prev.apiFailed,
    formFailedDelta: cur.formFailed - prev.formFailed,
  };
}

const str = { type: Type.STRING };

const analysisSchema = {
  type: Type.OBJECT,
  properties: {
    healthScore: { type: Type.INTEGER },
    verdict: str,
    summary: str,
    regression: str,
    issues: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { title: str, severity: str, cause: str, fix: str },
        required: ["title", "severity", "cause", "fix"],
      },
    },
    quickWins: { type: Type.ARRAY, items: str },
    followUps: { type: Type.ARRAY, items: str },
  },
  required: ["healthScore", "verdict", "summary", "regression", "issues", "quickWins", "followUps"],
};

function normalize(raw: any): Analysis {
  const severities = ["critical", "warning", "info"];
  return {
    healthScore: Math.max(0, Math.min(100, Math.round(Number(raw?.healthScore) || 0))),
    verdict: String(raw?.verdict || "Scan complete"),
    summary: String(raw?.summary || ""),
    regression: String(raw?.regression || ""),
    issues: (Array.isArray(raw?.issues) ? raw.issues : []).slice(0, 6).map((i: any) => ({
      title: String(i?.title || "Issue"),
      severity: severities.includes(i?.severity) ? i.severity : "info",
      cause: String(i?.cause || ""),
      fix: String(i?.fix || ""),
    })),
    quickWins: (Array.isArray(raw?.quickWins) ? raw.quickWins : []).slice(0, 4).map(String),
    followUps: (Array.isArray(raw?.followUps) ? raw.followUps : []).slice(0, 3).map(String),
  };
}

export async function analyzeScan(
  url: string,
  scan: any,
  previous: Summary | null,
  changes: any
): Promise<Analysis> {
  const prompt = `Target: ${url}
Scan data: ${JSON.stringify(compact(scan))}
Previous scan of this URL: ${previous ? JSON.stringify(previous) : "none"}
Changes since previous scan: ${changes ? JSON.stringify(changes) : "none"}

Rules:
- healthScore is 0-100. Start at 100 and subtract for downtime, 5xx errors, failed forms, failed endpoints and slow performance.
- A POST form returning 302 usually means success.
- If protectedPages is not empty and authenticated is false, say those pages need login and were not tested, and suggest adding a test account.
- If loginFailed is true, say the test account login failed and the credentials should be checked.
- A 404 on a POST-only route is not a bug.
- If crawlFailed is true, say the crawl did not run instead of claiming nothing was found.
- issues: at most 5, most serious first. severity is critical, warning or info.
- regression: one sentence comparing with the previous scan, or "First scan of this URL."
- followUps: exactly 3 short questions the user might ask next.
- summary: at most 2 sentences. Plain text only, no markdown.`;

  const res = await withRetry(() =>
    getClient().models.generateContent({
      model: MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          "You are StackMint, an expert QA engineer. Use only the scan data provided and never invent endpoints or errors.",
        responseMimeType: "application/json",
        responseSchema: analysisSchema,
        temperature: 0.3,
      },
    })
  );

  return normalize(JSON.parse(res.text ?? "{}"));
}

export function fallbackAnalysis(url: string, s: Summary): Analysis {
  let score = 100;
  if (!s.isUp) score -= 60;
  score -= Math.min(30, s.apiFailed * 5);
  score -= Math.min(30, s.formFailed * 10);
  if (s.score != null && s.score < 50) score -= 15;
  const issues: Issue[] = [];
  if (!s.isUp) {
    issues.push({
      title: "Site is not reachable",
      severity: "critical",
      cause: "The agent could not load the URL.",
      fix: "Make sure the app is running and the port is correct.",
    });
  }
  if (s.formFailed > 0) {
    issues.push({
      title: `${s.formFailed} form(s) failed`,
      severity: "critical",
      cause: "A form submission returned an error status.",
      fix: "Check the server logs for the failing route.",
    });
  }
  if (s.apiFailed > 0) {
    issues.push({
      title: `${s.apiFailed} endpoint(s) failed`,
      severity: "warning",
      cause: "An endpoint returned an error status.",
      fix: "Open the endpoint list and check its route.",
    });
  }
  return {
    healthScore: Math.max(0, score),
    verdict: "AI unavailable, rule-based summary",
    summary: `Scan of ${url} finished. The AI service did not respond, so this summary is rule-based.`,
    regression: "",
    issues,
    quickWins: [],
    followUps: [],
  };
}

export function toMarkdown(a: Analysis): string {
  const issues = a.issues.map((i) => `- **[${i.severity.toUpperCase()}] ${i.title}**: ${i.cause} Fix: ${i.fix}`).join("\n");
  const wins = a.quickWins.map((w) => `- ${w}`).join("\n");
  return `**Health ${a.healthScore}/100: ${a.verdict}**\n\n${a.summary}\n\n${a.regression}\n\n**Issues**\n${issues || "- None"}\n\n**Quick wins**\n${wins || "- None"}`;
}

export function createChat(url: string, scan: any, analysis: Analysis): any {
  return getClient().chats.create({
    model: MODEL,
    config: {
      systemInstruction:
        "You are StackMint, a QA assistant. Answer in short clean markdown, under 120 words unless asked for more. Show code only when the user asks for it. Use only the scan data you were given.",
    },
    history: [
      { role: "user", parts: [{ text: `Scan data for ${url}:\n${JSON.stringify(compact(scan))}` }] },
      { role: "model", parts: [{ text: toMarkdown(analysis) }] },
    ],
  });
}

export async function chatReply(chat: any, message: string): Promise<string> {
  const res = (await withRetry(() => chat.sendMessage({ message }))) as {text?: string};
  return res.text ?? "";
}

const fillSchema = {
  type: Type.ARRAY,
  items: { type: Type.OBJECT, properties: { key: str, value: str }, required: ["key", "value"] },
};

export async function suggestFormValues(fields: any[]): Promise<{ key: string; value: string }[]> {
  const res = await withRetry(() =>
    getClient().models.generateContent({
      model: MODEL,
      contents: `Form fields: ${JSON.stringify(fields)}`,
      config: {
        systemInstruction:
          "You generate realistic fake test data for web form fields. Return one entry per field key. Use only fake data. Emails must end in @example.com and include a random number. Passwords must be strong, like Test@12345. Respect minLength, maxLength and pattern.",
        responseMimeType: "application/json",
        responseSchema: fillSchema,
        temperature: 0.2,
      },
    })
  );
  const parsed = JSON.parse(res.text ?? "[]");
  return Array.isArray(parsed)
    ? parsed.filter((v: any) => typeof v?.key === "string" && typeof v?.value === "string")
    : [];
}