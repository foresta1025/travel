import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

export interface AccessSettings {
  ADMIN_ORIGIN?: string
  ACCESS_ISSUER?: string
  ACCESS_AUD?: string
  ADMIN_EMAIL?: string
}

interface AccessPolicy {
  origin: string
  issuer: string
  audience: string
  owner: string
}

export function accessPolicy(settings: AccessSettings): AccessPolicy | undefined {
  const origin = settings.ADMIN_ORIGIN
  const issuer = settings.ACCESS_ISSUER
  const audience = settings.ACCESS_AUD?.trim()
  const owner = settings.ADMIN_EMAIL?.trim().toLowerCase()
  if (!origin || !issuer || !audience || !owner) return
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) return
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner)) return
  try {
    const url = new URL(origin)
    const loopback = url.protocol === 'http:' && url.hostname === '127.0.0.1'
    if (url.origin !== origin || (url.protocol !== 'https:' && !loopback)) return
  } catch {
    return
  }
  return { origin, issuer, audience, owner }
}

type KeySource = (issuer: string) => JWTVerifyGetKey
const workersKeys = new Map<string, JWTVerifyGetKey>()

// The key endpoint comes solely from server configuration, never from a token or request.
export const cloudflareKeys: KeySource = issuer => {
  const configured = workersKeys.get(issuer)
  if (configured) return configured
  const keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), { timeoutDuration: 5000 })
  workersKeys.set(issuer, keys)
  return keys
}

export function accessVerifier(keys: KeySource = cloudflareKeys) {
  return async (request: Request, policy: AccessPolicy): Promise<'owner' | 'unauthenticated' | 'forbidden'> => {
    const token = request.headers.get('Cf-Access-Jwt-Assertion')
    if (!token || token.length > 16384) return 'unauthenticated'
    try {
      const { payload } = await jwtVerify(token, keys(policy.issuer), {
        algorithms: ['RS256'],
        issuer: policy.issuer,
        audience: policy.audience,
        requiredClaims: ['sub', 'email', 'iat', 'exp', 'type'],
        maxTokenAge: '24h',
      })
      if (payload.type !== 'app' || !payload.sub || typeof payload.email !== 'string') return 'unauthenticated'
      return payload.email.toLowerCase() === policy.owner ? 'owner' : 'forbidden'
    } catch {
      // Missing keys, invalid signatures and expired tokens all fail closed.
      return 'unauthenticated'
    }
  }
}
