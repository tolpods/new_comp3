/* Tolpods investor portal - configuration.
   Everything you are likely to change lives here (or in Admin > Settings). */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../js/public-config.js';
// 'live' = the real backend (Supabase) whenever js/public-config.js has a project URL and key.
// 'mock' = the browser-only prototype (data in localStorage, emails shown in the Dev mailbox). Automated tests force it with window.TP_FORCE_MOCK = true.
// To go back to the prototype for a demo, set USE_LIVE to false.
const USE_LIVE = false;   // v30 GitHub demo: the investor and admin pages run the browser-only prototype with sample investors and the Dev mailbox. Set to true for the real backend (docs/DEPLOY_LIVE.md).
const forced = typeof window !== 'undefined' && window.TP_FORCE_MOCK === true;
export const CONFIG = {
  mode: USE_LIVE && !forced && SUPABASE_URL && SUPABASE_ANON_KEY ? 'live' : 'mock',
  supabaseUrl: SUPABASE_URL, supabaseKey: SUPABASE_ANON_KEY,

  company: 'Tolpods',
  companyLegal: 'No Fak Tolpods Inc.',   // from the NDA you supplied (Party A)
  companyAddress: '1712 S Ventura Dr, Tempe, AZ 85281',
  companySigner: { name: 'Munazza Farooqi', title: 'President' },
  governingLaw: 'the State of Arizona',   // from the NDA you supplied (courts of Maricopa County, Arizona)
  legalApproved: true,     // true hides the "template draft, not approved by counsel" line on the NDA/SAFE; set false to show it again

  // Admins who can sign in at /investors/admin.html (first run only; later managed in the Admin screen).
  adminSeed: [
    { name: 'KJ',     email: 'kj@tolpods.com',     role: 'owner' },
    { name: 'Mahesh', email: 'mahesh@tolpods.com', role: 'owner' }
  ],
  fromEmail: 'Tolpods Investor Relations <investors@tolpods.com>',
  supportEmail: 'investors@tolpods.com',

  // Scheduling pages (Calendly and/or Google Calendar appointment page). Editable in Admin > Settings.
  // Two generic booking topics (no named people): investors pick the kind of question, you decide who answers.
  calendar: [
    { id: 'investment', label: 'Investment questions', blurb: 'The round, the SAFE, ownership, timing and risk. Ask anything about the terms.', calendly: '', google: '' },
    { id: 'product',    label: 'Product questions',    blurb: 'How Tolpods works: the technology, airport rollout and operations. Ask anything about the product.', calendly: '', google: '' }
  ],

  // Address verification. With a Google Address Validation API key it uses Google; otherwise OpenStreetMap
  // (Nominatim), otherwise a basic format check. Restrict the key to your site's domain in Google Cloud.
  googleAddressKey: '',

  // Investor invitation code: 7 characters, letters + numbers (no 0/O/1/I so codes are easy to read out).
  inviteCode: { length: 7, charset: 'alnum' },

  otp: { length: 6, ttlMin: 10, maxTries: 5, resendSec: 30 },
  sessionMin: 90
};
