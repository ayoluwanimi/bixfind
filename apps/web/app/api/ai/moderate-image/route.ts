import { NextRequest, NextResponse } from "next/server"
import { moderateImage, checkRateLimit } from "@bixfind/ai"
import { getAiCaller } from "@/lib/ai-caller"

export async function POST(request: NextRequest) {
  try {
    const { imageUrl } = await request.json()

    if (typeof imageUrl !== "string" || !/^https:\/\//.test(imageUrl) || imageUrl.length > 2048) {
      return NextResponse.json({ error: "imageUrl is required" }, { status: 400 })
    }

    const rateLimitResult = await checkRateLimit(await getAiCaller(request))
    if (!rateLimitResult.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 })
    }

    const result = await moderateImage(imageUrl)

    return NextResponse.json({
      safe: !result.flagged,
      action: result.action,
      categories: result.categories,
      moderatedUrl: result.text,
    })
  } catch (error) {
    console.error("[Moderate Image] Error:", error)
    // Not checked is not the same as safe.
    return NextResponse.json({ error: "Could not check this image" }, { status: 503 })
  }
}
