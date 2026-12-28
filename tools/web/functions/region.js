// Runs at Cloudflare as /region. Tells the site whether buying is closed where the visitor is. Stores nothing.
// Sources, read on 27 December 2026: docs.robinhood.com/rhj/restricted-jurisdictions names everything below
// except AE, which Robinhood's announcement of Stock Tokens adds. The issuer says that the list can change.
const CLOSED = new Set([
  'US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM', // the United States and its territories
  'CA', 'GB', 'CH', 'AE',
  'CU', 'BY', 'IR', 'KP', 'RU', 'SY', 'UA', 'SS', 'SD', 'MM', 'VE', // investors there are prohibited
]);
/** An unknown place (XX) and the Tor network (T1) count as closed. */
export const closed = (country) => !/^[A-Z]{2}$/.test(country ?? '') || country === 'XX' || CLOSED.has(country);
export const onRequestGet = ({ request }) => new Response(JSON.stringify({ closed: closed(request.cf?.country) }), {
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
