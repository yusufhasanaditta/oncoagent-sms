'use strict';
/**
 * Applink (hSenid Mobile / Banglalink) integration layer.
 *
 * Real mode: set APPLINK_APP_ID, APPLINK_PASSWORD and the endpoint URLs
 * (APPLINK_SMS_URL, APPLINK_USSD_URL, APPLINK_SUBSCRIPTION_URL) in the
 * environment. Payloads follow the Applink / Ideamart-style JSON shape
 * (applicationId + password + destinationAddresses + message).
 *
 * Mock mode (default, no credentials): every outbound message is recorded
 * in the in-app message log with status "mock" so the full demo flow works
 * without an SP account. The dashboard clearly labels this mode.
 *
 * Credentials are read from the environment only — never hardcode them.
 */

const config = {
  appId: process.env.APPLINK_APP_ID || '',
  password: process.env.APPLINK_PASSWORD || '',
  smsUrl: process.env.APPLINK_SMS_URL || '',
  ussdUrl: process.env.APPLINK_USSD_URL || '',
  subscriptionUrl: process.env.APPLINK_SUBSCRIPTION_URL || '',
  sourceAddress: process.env.APPLINK_SOURCE_ADDRESS || 'OncoAgent',
  careTeamPhone: process.env.CARE_TEAM_PHONE || '+8801000000000',
};

const live = Boolean(config.appId && config.password && config.smsUrl);

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`Applink ${res.status}: ${text.slice(0, 200)}`);
  return body;
}

/**
 * Send an SMS via Applink, or record it in mock mode.
 * `log(entry)` persists the message to the dashboard message log.
 * Returns the log entry.
 */
async function sendSms({ to, message, kind = 'sms', patientId = null }, log) {
  const entry = {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    direction: 'out',
    channel: 'sms',
    kind,
    to,
    patientId,
    body: message,
    status: live ? 'sending' : 'mock',
    provider: live ? 'applink' : 'mock',
  };
  if (live) {
    try {
      const resp = await postJson(config.smsUrl, {
        applicationId: config.appId,
        password: config.password,
        sourceAddress: config.sourceAddress,
        destinationAddresses: [to],
        message,
        encoding: '440', // UCS2/Bangla-safe encoding on Applink
      });
      entry.status = 'sent';
      entry.providerResponse = resp;
    } catch (err) {
      entry.status = 'failed';
      entry.error = String(err.message || err);
    }
  }
  log(entry);
  return entry;
}

/**
 * Subscription opt-in/opt-out via Applink Subscription API (mock-logged
 * when credentials/URL are absent). action: 'subscribe' | 'unsubscribe'
 */
async function subscription({ phone, action }, log) {
  const entry = {
    id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    direction: 'out',
    channel: 'subscription',
    kind: action,
    to: phone,
    body: `${action} ${phone}`,
    status: 'mock',
    provider: 'mock',
  };
  if (config.appId && config.password && config.subscriptionUrl) {
    try {
      const resp = await postJson(config.subscriptionUrl, {
        applicationId: config.appId,
        password: config.password,
        subscriberId: phone,
        action: action === 'subscribe' ? '1' : '0',
      });
      entry.status = 'sent';
      entry.provider = 'applink';
      entry.providerResponse = resp;
    } catch (err) {
      entry.status = 'failed';
      entry.provider = 'applink';
      entry.error = String(err.message || err);
    }
  }
  log(entry);
  return entry;
}

/**
 * Send a USSD push/menu message via Applink USSD API when configured.
 * (Session-based USSD replies are returned synchronously by the /ussd
 * endpoint in server.js; this helper covers outbound USSD pushes.)
 */
async function sendUssd({ to, message }, log) {
  const entry = {
    id: `ussd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    direction: 'out',
    channel: 'ussd',
    kind: 'ussd-push',
    to,
    body: message,
    status: 'mock',
    provider: 'mock',
  };
  if (config.appId && config.password && config.ussdUrl) {
    try {
      const resp = await postJson(config.ussdUrl, {
        applicationId: config.appId,
        password: config.password,
        destinationAddress: to,
        message,
        sessionTermination: 'MT_FIN',
      });
      entry.status = 'sent';
      entry.provider = 'applink';
      entry.providerResponse = resp;
    } catch (err) {
      entry.status = 'failed';
      entry.provider = 'applink';
      entry.error = String(err.message || err);
    }
  }
  log(entry);
  return entry;
}

module.exports = { config, live, sendSms, subscription, sendUssd };
