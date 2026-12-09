import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

function secretsMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const expectedSecret = (process.env.REVALIDATE_SECRET || "").trim();
  const providedSecret = (request.headers.get("x-revalidate-secret") || "").trim();

  if (!secretsMatch(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const rawSlug =
    body && typeof body === "object" && "slug" in body && typeof (body as { slug: unknown }).slug === "string"
      ? (body as { slug: string }).slug
      : "";
  const slug = rawSlug.trim().toLowerCase();

  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    return NextResponse.json({ error: "Valid clinic slug is required" }, { status: 400 });
  }

  const tag = `clinic-${slug}`;
  revalidateTag(tag);
  revalidatePath(`/${slug}`);
  revalidatePath(`/dr/${slug}`);

  return NextResponse.json({ revalidated: true, slug, tag }, { status: 200 });
}
