import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const apiKey = process.env.GEMINI_API_KEY;

if (!apiKey) {
  console.error("CRITICAL: GEMINI_API_KEY is missing from environment variables!");
}


const ai = new GoogleGenAI({ apiKey: apiKey! });

interface Data {
    url: string;
    status: any;
    api: any;
    forms: any;
    perfomance: any;
}

export default async function Anyanlyze(data: Data) {
    try {
        const prompt = `You are an expert web auditor and QA debugging agent. Analyze the following website test scan results and give a detailed diagnostic breakdown of problems found and how to fix them.

Scan Data:
- Target URL: ${data.url}
- Status Code / Result: ${JSON.stringify(data.status)}
- Discovered APIs: ${JSON.stringify(data.api, null, 2)}
- Discovered Forms: ${JSON.stringify(data.forms, null, 2)}
- Performance Metrics: ${JSON.stringify(data.perfomance, null, 2)}

Please provide:
1. An executive summary of the overall health of the site.
2. Specific root-cause analysis for any broken features or forms.
3. Actionable developer steps to resolve each issue.
    `.trim();

        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
          config: {
            systemInstruction: "You are a professional website debugger and technical assistant.",
          },
        });
        
        const analysisResult = response.text;
        console.log("AI Analysis Generated Successfully:\n", analysisResult);
        return analysisResult;
    } catch (error: any) {
        console.log("error running Ai agent", error);
    }
}