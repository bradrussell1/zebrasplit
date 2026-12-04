/**
 * RFC 9116 security.txt. Expires must stay under a year out, so the file is rebuilt daily
 * and always reads "one year from today": no manual renewal to forget.
 */
export const revalidate = 86400;

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function GET() {
  const expires = new Date(Date.now() + YEAR_MS);
  expires.setUTCHours(0, 0, 0, 0);
  const body = [
    "Contact: mailto:support@zebrasplit.com",
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    "Canonical: https://zebrasplit.com/.well-known/security.txt",
    "Policy: https://zebrasplit.com/privacy",
    "",
  ].join("\n");
  return new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
}
