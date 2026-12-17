import mongoose from "mongoose";

const scanSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    url: { type: String, required: true },
    isUp: Boolean,
    score: Number,
    responseTimeMs: Number,
    apiCount: Number,
    apiFailed: Number,
    formCount: Number,
    formFailed: Number,
    result: { type: mongoose.Schema.Types.Mixed, required: true },
    analysis: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

scanSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("Scan", scanSchema);