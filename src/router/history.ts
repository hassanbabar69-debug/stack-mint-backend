import { Router, Request, Response } from "express";
import mongoose from "mongoose";
import Scan from "../model/Scan";
import { requireAuth } from "./auth";

const router = Router();
router.use(requireAuth);

const safe =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response) =>
    fn(req, res).catch((e) => {
      console.error("History error:", e);
      res.status(500).json({ error: "Server error" });
    });

router.get(
  "/",
  safe(async (req, res) => {
    const scans = await Scan.find({ userId: (req as any).userId })
      .select("-result")
      .sort({ createdAt: -1 })
      .limit(50);
    res.json({ scans });
  })
);

router.get(
  "/:id",
  safe(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Scan not found" });
    const scan = await Scan.findOne({ _id: req.params.id, userId: (req as any).userId });
    if (!scan) return res.status(404).json({ error: "Scan not found" });
    res.json({ scan });
  })
);

router.delete(
  "/:id",
  safe(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Scan not found" });
    await Scan.deleteOne({ _id: req.params.id, userId: (req as any).userId });
    res.json({ message: "Deleted" });
  })
);

export default router;