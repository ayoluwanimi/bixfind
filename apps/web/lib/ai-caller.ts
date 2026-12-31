import { getClientIp, getSessionUser } from '@/lib/api-guard'

/** Who to count an AI request against. Never a header the caller can choose. */
export async function getAiCaller(request: Request): Promise<string> {
  const user = await getSessionUser()
  return user ? `user:${user.id}` : `ip:${getClientIp(request)}`
}
