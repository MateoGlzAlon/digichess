// A Vercel function, the only code that runs outside the browser: it gives a page a pass of two hours for the relay of Cloudflare.
// The networks of phones often do not let two devices connect to each other. The relay cannot read what it passes on.
// Without its two environment variables there is no relay, and the rooms only connect directly.
const SECONDS = 7200 // a link that lasts longer opens again with a new pass

export async function POST(request) {
  const { TURN_KEY_ID: id, TURN_KEY_TOKEN: token } = process.env
  if (!id || !token) return new Response(null, { status: 404 })
  // shortcut: this stops other websites, not a program that lies about its origin; limit the passes if the relay is ever misused
  if (request.headers.get('origin') !== `https://${request.headers.get('host')}`) return new Response(null, { status: 403 })
  const answer = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl: SECONDS }),
  }).catch(() => null)
  if (!answer?.ok) {
    console.error('The relay gave no pass:', answer?.status ?? 'no answer')
    return new Response(null, { status: 502 })
  }
  const { iceServers } = await answer.json()
  return Response.json({ iceServers }, { headers: { 'cache-control': 'no-store' } })
}
