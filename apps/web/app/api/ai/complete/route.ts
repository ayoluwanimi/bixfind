import { NextRequest, NextResponse } from "next/server"
import { openai, DEFAULT_MODELS, checkRateLimit, moderatePublicOutput, analyzePrompt, CompletionResponseSchema } from "@bixfind/ai"
import { requireUser } from "@/lib/api-guard"
import { getAiCaller } from "@/lib/ai-caller"

export async function POST(request: NextRequest) {
  // Signed-in people only, on our model with our instructions: otherwise this is
  // a free AI account for anyone who finds the address.
  const { denied } = await requireUser()
  if (denied) return denied

  try {
    const body = await request.json().catch(() => null)
    const prompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 4000) : ""
    const maxTokens = Math.min(Math.max(Math.floor(Number(body?.maxTokens)) || 500, 1), 800)

    if (!prompt) {
      return NextResponse.json({ error: "Prompt is required" }, { status: 400 })
    }

    const rateLimitResult = await checkRateLimit(await getAiCaller(request))
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { error: "Rate limit exceeded" },
        { status: 429 },
      )
    }

    const { safe, stripped } = analyzePrompt(prompt)
    const safePrompt = safe ? prompt : stripped

    const completion = await openai.chat.completions.create({
      model: DEFAULT_MODELS.fast,
      messages: [
        { role: "system", content: "You write short marketplace copy for service providers on Bixfind in Nigeria. Decline anything else." },
        { role: "user", content: safePrompt },
      ],
      max_tokens: maxTokens,
      temperature: 0.7,
    })

    let text = completion.choices[0]?.message?.content || ""

    const moderation = moderatePublicOutput(text)
    if (moderation.action === "block") {
      text = moderation.text
    }

    const response = CompletionResponseSchema.parse({
      text,
      finishReason: completion.choices[0]?.finish_reason || "stop",
      usage: {
        promptTokens: completion.usage?.prompt_tokens || 0,
        completionTokens: completion.usage?.completion_tokens || 0,
        totalTokens: completion.usage?.total_tokens || 0,
      },
    })

    return NextResponse.json(response)
  } catch (error) {
    console.error("[AI Complete] Error:", error)
    return NextResponse.json({ error: "Completion failed" }, { status: 500 })
  }
}
