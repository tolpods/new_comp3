/* Picks the data layer once per page load:
   - live  -> api-live.js (Supabase: database, sign-in codes, server functions)
   - mock  -> api-mock.js (the browser-only prototype used for demos and automated tests)
   Both expose the same names, so the pages do not care which one runs. */
import { CONFIG } from './config.js';
const impl = CONFIG.mode === 'live' ? await import('./api-live.js') : await import('./api-mock.js');
export const {
  ready, refresh, session, logout, audit, sendMail,
  adminRequestCode, adminVerify, adminMfaEnroll, adminMfaVerify, adminMe, listAdmins, addAdmin, removeAdmin,
  listInvites, createPool, lookupCode, createInvite, inviteLink, sendInvite, createDemoInvite, revokeInvite,
  investorRequestCode, investorVerify, investorMe, saveProfile, signNda, emailNdaCopy,
  CHOICE_MSG, recordChoice, SURVEY_Q, recordSurvey, saveDraft, markViewed, click, submitSafe,
  createTicket, listTickets, replyTicket, setTicketStatus,
  STATUS, SECTIONS, statusOf, dashboard, setSafeStatus, getSettings, saveSettings, publicSettings, mailbox, clearMailbox
} = impl;
