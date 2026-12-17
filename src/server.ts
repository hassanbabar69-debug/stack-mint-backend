import dns from "dns";

dns.setServers(["8.8.8.8", "1.1.1.1"]);
import "dotenv/config";
import express, { Request, Response } from "express";
import http from "http";
import crypto from "crypto";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { Server } from "socket.io";
import authRoutes, { requireAuth } from "./router/auth";
import historyRoutes from "./router/history";
import Scan from "./model/Scan";
import {
  analyzeScan,
  createChat,
  chatReply,
  suggestFormValues,
  summarize,
  compare,
  fallbackAnalysis,
  toMarkdown,
  type Summary,
} from "./ai/analyze";

const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";
const PORT = Number(process.env.PORT) || 5000;

const app = express();
app.set("trust proxy", 1);
app.use(cors({
  origin: CLIENT_URL,
  credentials: true,
}));

app.options("*", cors({
  origin: CLIENT_URL,
  credentials: true,
}));

app.use(express.json());
app.use(cookieParser());

app.use("/auth", authRoutes);
app.use("/history", historyRoutes);

mongoose
  .connect(process.env.MONGO_URI!)
  .then(() => console.log("MongoDB connected"))
  .catch((err) => console.error("MongoDB connection failed:", err));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const connectedAgents: { [code: string]: any } = {};
const chatSession: { [id: string]: { chat: any; userId: string } } = {};

io.on("connection", (socket) => {
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  connectedAgents[code] = socket;
  socket.emit("paired", { code });
  console.log("Agent connected:", code);

  let aiCalls = 0;
  socket.on("ai-fill", async (fields: any, callback: any) => {
    if (typeof callback !== "function") return;
    if (!Array.isArray(fields) || fields.length === 0 || fields.length > 40 || aiCalls >= 60) {
      return callback([]);
    }
    aiCalls++;
    try {
      callback(await suggestFormValues(fields));
    } catch (e) {
      console.error("ai-fill failed:", e);
      callback([]);
    }
  });

  socket.on("disconnect", () => {
    delete connectedAgents[code];
    console.log("Agent disconnected:", code);
  });
});

function askAgent(
  code: string,
  url: string,
  login?: { email: string; password: string },
  timeoutMs = 300000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const agent = connectedAgents[code];
    if (!agent) return reject(new Error("Agent not connected"));

    agent.timeout(timeoutMs).emit("run-scan", { url, login }, (err: any, response: any) => {
      if (err) return reject(new Error("Agent did not respond in time"));
      resolve(response);
    });
  });
}

function toSummary(doc: any): Summary {
  return {
    isUp: !!doc.isUp,
    score: doc.score ?? null,
    responseTimeMs: doc.responseTimeMs ?? null,
    apiCount: doc.apiCount ?? 0,
    apiFailed: doc.apiFailed ?? 0,
    formCount: doc.formCount ?? 0,
    formFailed: doc.formFailed ?? 0,
  };
}

app.get("/", (req: Request, res: Response) => {
  res.send("Server is running");
});

app.post("/scan", requireAuth, async (req: Request, res: Response) => {
    const { url, agentCode, login } = req.body;
  const userId = (req as any).userId;

  const loginInfo =
    login &&
    typeof login.email === "string" &&
    typeof login.password === "string" &&
    login.email.length > 0 &&
    login.email.length <= 200 &&
    login.password.length > 0 &&
    login.password.length <= 200
      ? { email: login.email, password: login.password }
      : undefined;

  if (!url) return res.status(400).json({ error: "URL is required" });
  if (!agentCode) return res.status(400).json({ error: "Agent code is required" });

  let scan;
  try {
       scan = await askAgent(agentCode, url, loginInfo);
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  if (scan.error) return res.status(400).json({ error: scan.error });

  const current = summarize(scan);
  const previousDoc: any = await Scan.findOne({ userId, url }).sort({ createdAt: -1 }).lean();
  const previous = previousDoc ? toSummary(previousDoc) : null;
  const changes = previous ? compare(previous, current) : null;

  let analysis;
  try {
    analysis = await analyzeScan(url, scan, previous, changes);
  } catch (e) {
    console.error("AI analysis failed:", e);
    analysis = fallbackAnalysis(url, current);
  }

  let sessionid: string | null = null;
  try {
    const ids = Object.keys(chatSession);
    const oldestId = ids[0];
    if (ids.length > 200 && oldestId) delete chatSession[oldestId];
    sessionid = `session_${crypto.randomBytes(8).toString("hex")}`;
    chatSession[sessionid] = { chat: createChat(url, scan, analysis), userId };
  } catch (e) {
    console.error("Chat creation failed:", e);
    sessionid = null;
  }

  try {
    await Scan.create({ userId, url, ...current, result: scan, analysis });
  } catch (e) {
    console.error("Could not save scan:", e);
  }

  res.json({ sessionid, result: scan, analysis, answer: toMarkdown(analysis), changes });
});

app.post("/chat", requireAuth, async (req: Request, res: Response) => {
  const { sessionid, message } = req.body;
  if (typeof sessionid !== "string" || !sessionid) {
    return res.status(404).json({ error: "Session not found. Please run a scan first." });
  }
 const entry = chatSession[sessionid];
  if (!entry || entry.userId !== (req as any).userId) {
    return res.status(404).json({ error: "Session not found. Please run a scan first." });
  }
  if (typeof message !== "string" || !message.trim() || message.length > 1000) {
    return res.status(400).json({ error: "Invalid message" });
  }

  try {
    res.json({ reply: await chatReply(entry.chat, message) });
  } catch (e: any) {
    console.error("Chat error:", e);
    res.status(500).json({ error: "The AI could not answer right now. Try again." });
  }
});

server.listen(PORT, () => console.log(`Server running on port ${PORT}`));