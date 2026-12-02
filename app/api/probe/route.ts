import { NextResponse } from "next/server";
import { checkVitals, listSnapshots, normalizeUrl } from "@/lib/wayback";

export const runtime = "nodejs";

// GET /api/probe?url=... -> is the site alive, and what does the archive hold?
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("url") ?? "";
  const url = normalizeUrl(raw);
  if (!url) return NextResponse.json({ error: "That doesn't look like a web address." }, { status: 400 });

  const [vitals, snapshots] = await Promise.allSettled([checkVitals(url), listSnapshots(url)]);
  if (snapshots.status === "rejected") {
    return NextResponse.json(
      { error: `The archive didn't answer: ${(snapshots.reason as Error).message}` },
      { status: 502 },
    );
  }
  return NextResponse.json(
    {
      url,
      vitals: vitals.status === "fulfilled" ? vitals.value : null,
      snapshots: snapshots.value,
    },
    { headers: { "cache-control": "public, max-age=600" } },
  );
}
