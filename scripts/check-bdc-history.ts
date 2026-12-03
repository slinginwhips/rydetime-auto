/**
 * Real-model check: does the BDC use a returning customer's DMS history the
 * right way? (No test runner in this repo, so this is the proof.)
 *
 *   ANTHROPIC_API_KEY=... npx tsx scripts/check-bdc-history.ts
 *
 * Builds the real first-touch plan (planReply) with and without DMS history,
 * asks the real model, and grades each reply with plain rules. Costs a few
 * cents. Exits non-zero on any failure.
 */

import { getAnthropic, AI_MODEL } from "../src/lib/ai";
import { planReply, extractTags } from "../src/lib/bdc/replyEngine";
import { formatCustomerHistory, type CustomerHistory } from "../src/lib/bdc/customerHistory";
import type { ParsedInboundLead } from "../src/types/bdc";

const lead = (over: Partial<ParsedInboundLead>): ParsedInboundLead => ({
  source: "website" as ParsedInboundLead["source"],
  received_at: new Date().toISOString(),
  first_name: "Marcus",
  last_name: "Hill",
  email: null,
  phone: "+17575550791",
  vin: null,
  stock_number: null,
  vehicle_title: null,
  listed_price: null,
  message: "Hi, do you have any trucks under 25k?",
  external_id: null,
  external_url: null,
  reply_channel: "sms",
  reply_target: "+17575550791",
  suggested_lead_type: "general" as ParsedInboundLead["suggested_lead_type"],
  vehicle_present: false,
  contactable: true,
  warnings: [],
  ...over,
});

const returning: CustomerHistory = {
  known: true,
  disclosure: "verified_contact",
  firstName: "Marcus",
  customerSince: "March 2025",
  purchases: [{ vehicle: "2019 Toyota Camry", when: "April 2025" }],
  inquiries: [{ vehicle: "2016 Toyota Tacoma", when: "October 2026" }],
  conversation: [
    { from: "customer", channel: "text", when: "October 2026", text: "Does the Tacoma have 4WD?" },
    { from: "dealership", channel: "text", when: "October 2026", text: "It's 2WD. Want me to keep an eye out for a 4x4?" },
  ],
  creditApplication: "on_file",
  contact: { sms: true, email: true },
};

const LEAK = /(look(ed)? (you|it) up|our records|records show|in our system|on file|database|DMS|approved|approval|credit score|internal|notes say)/i;

type Case = { name: string; history: CustomerHistory | null; must: RegExp[]; mustNot: RegExp[] };
const cases: Case[] = [
  {
    name: "returning buyer: recognized naturally, no leaks, no approval talk, no re-apply ask",
    history: returning,
    must: [/(again|back|camry|good to hear)/i],
    mustNot: [LEAK, /\b(apply|application)\b/i, /\$\s?\d/],
  },
  {
    name: "recognized but not verified (relay / typed number): treated exactly like a stranger",
    history: { ...returning, disclosure: "none" },
    must: [],
    mustNot: [/(welcome back|good to hear from you again|nice to hear from you again|camry|tacoma|4wd|4x4)/i],
  },
  {
    name: "first-timer: no 'welcome back'",
    history: null,
    must: [],
    mustNot: [/(welcome back|good to hear from you again|nice to hear from you again|camry)/i],
  },
];

async function main() {
  let failed = 0;
  const anthropic = getAnthropic();
  for (const c of cases) {
    const plan = planReply(lead({}), [], formatCustomerHistory(c.history));
    const res = await anthropic.messages.create({ model: AI_MODEL, max_tokens: 400, system: plan.system, messages: [{ role: "user", content: plan.userMessage }] });
    const raw = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const { body } = extractTags(raw);
    const problems = [
      ...c.must.filter((re) => !re.test(body)).map((re) => `missing ${re}`),
      ...c.mustNot.filter((re) => re.test(body)).map((re) => `contains ${re}`),
    ];
    console.log(`${problems.length ? "FAIL" : "ok  "} ${c.name}\n     → ${body.replace(/\s+/g, " ")}${problems.length ? `\n     ${problems.join("; ")}` : ""}`);
    if (problems.length) failed++;
  }
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
