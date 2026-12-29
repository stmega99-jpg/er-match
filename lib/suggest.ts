// Server-only. Specialty suggestions from a symptom text.
// The AI only proposes specialties from the fixed list; it never removes hospitals or
// picks one. The paramedic edits the proposal before any request is sent.
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { generateText } from "ai";
import { SPECIALTIES, SPECIALTY_CODES } from "@/lib/specialties";

export const MAX_TEXT = 500;

const INSTRUCTIONS = `You help a paramedic in a FICTIONAL training simulator. All cases are made up.
From the symptom description, choose which hospital specialties are likely needed.
Choose 1 to 5 codes ONLY from this list:
${SPECIALTIES.map((s) => `- ${s.code}: ${s.label}`).join("\n")}
Answer with JSON only, no other text, in this shape:
{"specialties": ["code", "..."], "reason": "one short sentence"}
Do not name hospitals. Do not give treatment advice. If unsure, include "emergency".`;

// Keep only known codes, in list order, at most 5.
export function cleanCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const set = new Set(value.filter((v): v is string => typeof v === "string"));
  return SPECIALTY_CODES.filter((c) => set.has(c)).slice(0, 5);
}

// Used when the AI limit is reached or the AI call fails. Simple, predictable rules.
const RULES: [RegExp, string][] = [
  [/head|skull|brain|unconscious|seizure/i, "neurosurgery"],
  [/jaw|teeth|tooth|mouth|oral/i, "oral_surgery"],
  [/face|facial|cheek|laceration|burn/i, "plastic_surgery"],
  [/pregnan|labor|labour|contraction/i, "obstetrics"],
  [/child|kid|infant|baby|toddler|swallow/i, "pediatrics"],
  [/ear|nose|throat|swallow|choking/i, "ent"],
];
export function ruleBasedCodes(text: string): string[] {
  const hits = new Set(RULES.filter(([re]) => re.test(text)).map(([, c]) => c));
  if (hits.size === 0) hits.add("emergency");
  return SPECIALTY_CODES.filter((c) => hits.has(c)).slice(0, 5);
}

let bedrock: ReturnType<typeof createAmazonBedrock> | undefined;

export async function aiCodes(text: string): Promise<{ codes: string[]; reason: string }> {
  const modelId = process.env.BEDROCK_MODEL_ID;
  if (!modelId) throw new Error("BEDROCK_MODEL_ID is not set");
  bedrock ??= createAmazonBedrock({ region: process.env.BEDROCK_REGION, credentialProvider: fromNodeProviderChain() });
  const { text: out } = await generateText({
    model: bedrock(modelId),
    instructions: INSTRUCTIONS,
    prompt: text,
    temperature: 0,
    maxOutputTokens: 200,
    abortSignal: AbortSignal.timeout(15000),
  });
  const json = out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1);
  const parsed = JSON.parse(json) as { specialties?: unknown; reason?: unknown };
  const codes = cleanCodes(parsed.specialties);
  if (codes.length === 0) throw new Error("no valid specialty in the answer");
  const reason = typeof parsed.reason === "string" ? parsed.reason.slice(0, 200) : "";
  return { codes, reason };
}
