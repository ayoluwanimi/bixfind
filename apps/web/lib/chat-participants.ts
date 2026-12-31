import { createAdminClient } from '@/lib/supabase/admin'

export interface Participant {
  id: string
  name: string | null
  avatar_url: string | null
}

/**
 * Name and picture for the people in a conversation the caller belongs to.
 * The users table is closed to browsers because it holds emails and identity
 * documents, so the server looks up these three fields and nothing else.
 */
export async function getParticipants(ids: string[]): Promise<Map<string, Participant>> {
  const admin = createAdminClient()
  const { data, error } = await admin.from('users').select('id, name, avatar_url').in('id', ids)
  if (!error) return new Map((data ?? []).map((u: any) => [u.id, u]))
  // Older copies of the table call the picture column `avatar`.
  const { data: older } = await admin.from('users').select('id, name, avatar').in('id', ids)
  return new Map((older ?? []).map((u: any) => [u.id, { id: u.id, name: u.name, avatar_url: u.avatar }]))
}
