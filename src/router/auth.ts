import { Router, Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../model/User";

const router = Router();

const isProd = process.env.NODE_ENV === "production";

const cookieOptions = {
  httpOnly: true,
  sameSite: (isProd ? "none" : "lax") as "none" | "lax",
  secure: isProd,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

function getSecret(): string {
  const secret = process.env.TOKEN_KEY;
  if (!secret) throw new Error("TOKEN_KEY is missing from .env");
  return secret;
}

function signToken(userId: string) {
  return jwt.sign({ userId }, getSecret(), { expiresIn: "7d" });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.token;
  if (!token) return res.status(401).json({ error: "Not logged in" });

  try {
    const payload = jwt.verify(token, getSecret()) as { userId: string };
    (req as any).userId = payload.userId;
    next();
  } catch (e: any) {
    console.log("JWT verify failed:", e.message);
    return res.status(401).json({ error: "Session expired. Please sign in again." });
  }
}

router.post("/signup", async (req: Request, res: Response) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: "All fields are required" });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: "Password must be at least 6 characters" });
  }

  try {
    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) return res.status(409).json({ error: "Email already registered" });

    const hash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, password: hash });

    res.cookie("token", signToken(user.id), cookieOptions);
    res.status(201).json({ user: { id: user.id, name: user.name, email: user.email } });
  } catch (e) {
    console.error("Signup error:", e);
    res.status(500).json({ error: "Signup failed" });
  }
});

router.post("/signin", async (req: Request, res: Response) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    const valid = user ? await bcrypt.compare(password, user.password) : false;

    if (!user || !valid) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    res.cookie("token", signToken(user.id), cookieOptions);
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  } catch (e) {
    console.error("Signin error:", e);
    res.status(500).json({ error: "Signin failed" });
  }
});

router.post("/signout", (req: Request, res: Response) => {
  res.clearCookie("token", { ...cookieOptions, maxAge: undefined });
  res.json({ message: "Signed out" });
});

router.get("/me", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = await User.findById((req as any).userId).select("name email");
    if (!user) return res.status(401).json({ error: "User not found" });
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  } catch (e) {
    console.error("Me error:", e);
    res.status(500).json({ error: "Could not load user" });
  }
});

export default router;