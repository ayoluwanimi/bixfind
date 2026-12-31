import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getClientIp, serverError, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { NextResponse } from 'next/server'
import { z } from 'zod'

// Accounts can only be opened as one of these. Admins are made by an admin.
const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72, 'Password must be at most 72 characters'),
  fullName: z.string().trim().min(1, 'Name is required').max(120),
  phone: z.string().trim().max(30).default(''),
  userType: z.enum(['customer', 'user', 'provider']).catch('customer'),
})

async function supabaseUpsertUser(supabaseUserId: string, email: string, fullName: string, phone: string, userType: string) {
  try {
    const admin = createAdminClient()
    const now = new Date().toISOString()
    const { error } = await admin.from('users').upsert({
      id: supabaseUserId,
      email,
      name: fullName,
      phone: phone || '',
      role: userType || 'customer',
      is_verified: true,
      is_active: true,
      is_suspended: false,
      wallet: JSON.stringify({ balance: 0 }),
      created_at: now,
      updated_at: now,
    }, { onConflict: 'id' })

    if (error) {
      console.warn('Supabase user insert failed (table may not exist yet):', error.message)
    }
  } catch (err) {
    console.warn('Failed to upsert user into Supabase DB:', err)
  }
}

export async function POST(request: Request) {
  if (!takeRateLimit(`signup:${getClientIp(request)}`, 5, 60_000)) {
    return tooManyRequests('Too many signup attempts. Try again later.')
  }

  try {
    const body = await request.json().catch(() => ({}))
    const parsed = signupSchema.safeParse({ ...body, fullName: body?.fullName || body?.name, phone: body?.phone || '' })
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Check your details' }, { status: 400 })
    }
    const { email: normalizedEmail, password, fullName: displayName, phone, userType: effectiveUserType } = parsed.data
    const referredBy = body?.referredBy
    const metadata = {
      full_name: displayName,
      phone: phone || '',
      role: effectiveUserType,
      user_type: effectiveUserType,
      referred_by: typeof referredBy === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(referredBy) ? referredBy : null,
    }

    const admin = getAdminClient()
    if (admin) {
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: true,
        user_metadata: metadata,
      })

      if (createErr) {
        console.warn('signup failed:', createErr.message)
        return NextResponse.json({ error: 'Could not create this account. If you already have one, sign in instead.' }, { status: 400 })
      }

      // Insert into Supabase's public.users table so admin & homepage counters update
      await supabaseUpsertUser(created.user.id, normalizedEmail, displayName, phone || '', effectiveUserType)

      // Sign in to return a valid session
      const supabase = await createClient()
      const { data: signedIn, error: signInErr } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      })

      if (signInErr || !signedIn.session) {
        return NextResponse.json({
          success: true,
          user: created.user,
          session: null,
          message: 'Account created. Please log in.',
        })
      }

      return NextResponse.json({
        success: true,
        user: signedIn.user,
        session: sessionFlag(signedIn.session),
      })
    }

    // Fallback — admin client not available (no service role key)
    const supabase = await createClient()
    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: { data: metadata },
    })

    if (error) {
      console.warn('signup failed:', error.message)
      return NextResponse.json({ error: 'Could not create this account. If you already have one, sign in instead.' }, { status: 400 })
    }

    // Insert into Supabase DB
    if (data.user) {
      await supabaseUpsertUser(data.user.id, normalizedEmail, displayName, phone || '', effectiveUserType)
    }

    // Auto-confirm if email confirmation is enabled and no session returned
    if (data.user && !data.session) {
      try {
        const adminFallback = createAdminClient()
        await adminFallback.auth.admin.updateUserById(data.user.id, { email_confirm: true })

        const { data: signedIn, error: signInErr } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        })

        if (!signInErr && signedIn.session) {
          return NextResponse.json({
            success: true,
            user: signedIn.user,
            session: sessionFlag(signedIn.session),
          })
        }
      } catch {
        console.warn('Auto-confirm failed')
      }
    }

    return NextResponse.json({
      success: true,
      user: data.user,
      session: sessionFlag(data.session),
    })
  } catch (error) {
    return serverError('signup', error)
  }
}

/** The real session is in the auth cookies; the page only needs to know it exists. */
function sessionFlag(session: { expires_at?: number } | null) {
  return session ? { access_token: 'cookie', expires_at: session.expires_at } : null
}

function getAdminClient() {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null
    return createAdminClient()
  } catch {
    return null
  }
}
