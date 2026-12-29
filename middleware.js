// Password-protects the private stats page. Set STATS_PASSWORD in Vercel → Settings → Environment Variables.
export const config = { matcher: ['/stats', '/stats.html'] };
export default function middleware(request) {
  const pass = process.env.STATS_PASSWORD;
  const auth = request.headers.get('authorization') || '';
  if (pass && auth.startsWith('Basic ')) {
    const text = atob(auth.slice(6));
    if (text.slice(text.indexOf(':') + 1) === pass) return; // correct: show the page
  }
  return new Response('Password required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Stats"' } });
}
