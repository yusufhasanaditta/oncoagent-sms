'use strict';
/**
 * OncoAgent SMS — AppQuest 2.0 MVP by Datour X.
 * Zero-dependency Node.js app: `node server.js` (PORT env, default 3000).
 *
 * Cancer care follow-up over SMS/USSD via Applink. The system never
 * diagnoses or changes treatment — red flags alert the care team and the
 * doctor decides. Demo data is synthetic only.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const applink = require('./lib/applink');
const store = require('./lib/store');

const PORT = process.env.PORT || 3000;
const { state } = store;

// ---------- message templates (Bangla, plain language) ----------
const T = {
  welcome: (p) =>
    `OncoAgent SMS-এ স্বাগতম, ${p.name}। আপনার পরবর্তী অ্যাপয়েন্টমেন্ট: ${p.nextAppointment}। বন্ধ করতে STOP লিখে পাঠান।`,
  reminder: (p) =>
    `রিমাইন্ডার: আপনার অ্যাপয়েন্টমেন্ট ${p.nextAppointment} তারিখে। আজকের ওষুধ: ${p.medicine}। কোনো সমস্যা হলে এই নম্বরে জানান।`,
  checkin: () =>
    'আজ আপনার জ্বর আছে কি? উত্তর দিন: 1 = হ্যাঁ, জ্বর আছে। 2 = না, জ্বর নেই।',
  reassuranceOk: () =>
    'ধন্যবাদ, আপনার উত্তর রেকর্ড করা হয়েছে। ভালো থাকুন। জ্বর, রক্তপাত বা তীব্র ব্যথা হলে সঙ্গে সঙ্গে জানান।',
  reassuranceAlert: () =>
    'আপনার উত্তর পেয়েছি। আমাদের কেয়ার টিম শীঘ্রই আপনাকে ফোন করবে। জরুরি অবস্থায় নিকটস্থ হাসপাতালে যান।',
  careTeamAlert: (p, symptom) =>
    `RED FLAG: ${p.name} (${p.phone}) reported ${symptom}. Next appointment ${p.nextAppointment}. Please call the patient now. — OncoAgent SMS`,
  stopped: () =>
    'আপনার OncoAgent SMS সাবস্ক্রিপশন বন্ধ করা হয়েছে। আবার শুরু করতে START লিখে পাঠান।',
  started: () =>
    'আপনার OncoAgent SMS সাবস্ক্রিপশন আবার চালু হয়েছে। বন্ধ করতে STOP লিখে পাঠান।',
};

// ---------- red-flag parsing ----------
const RED_FLAG_WORDS = [
  { symptom: 'fever', words: ['জ্বর', 'jor', 'fever'] },
  { symptom: 'bleeding', words: ['রক্ত', 'rokto', 'bleed'] },
  { symptom: 'severe pain', words: ['তীব্র ব্যথা', 'ব্যথা', 'betha', 'pain'] },
];

function parseReply(patient, text) {
  const t = String(text || '').trim().toLowerCase();
  if (t === 'stop' || t === 'unsubscribe') return { type: 'stop' };
  if (t === 'start' || t === 'subscribe') return { type: 'start' };
  // Keyword symptoms anywhere in the message
  for (const rf of RED_FLAG_WORDS) {
    if (rf.words.some((w) => t.includes(w)) && !/(নেই|na\b|no\b|নাই)/.test(t)) {
      return { type: 'red-flag', symptom: rf.symptom };
    }
  }
  // Numeric answer to a pending check-in
  if (patient && patient.pendingCheckin) {
    if (t === '1' || t === 'হ্যাঁ' || t === 'ha' || t === 'yes') {
      return { type: 'red-flag', symptom: patient.pendingCheckin.symptom || 'fever' };
    }
    if (t === '2' || t === 'না' || t === 'na' || t === 'no') return { type: 'ok' };
  }
  return { type: 'unknown' };
}

async function handleInboundSms(from, text) {
  const patient = store.findPatient(from);
  store.logMessage({
    id: `in_${Date.now()}`,
    at: new Date().toISOString(),
    direction: 'in',
    channel: 'sms',
    kind: 'inbound',
    from,
    patientId: patient ? patient.id : null,
    body: text,
    status: 'received',
    provider: applink.live ? 'applink' : 'mock',
  });
  if (!patient) return { ok: false, error: 'unknown patient phone', from };

  const parsed = parseReply(patient, text);

  if (parsed.type === 'stop') {
    patient.subscribed = false;
    patient.pendingCheckin = null;
    store.timeline(patient, 'Unsubscribed via STOP keyword');
    await applink.subscription({ phone: patient.phone, action: 'unsubscribe' }, store.logMessage);
    await applink.sendSms({ to: patient.phone, message: T.stopped(), kind: 'opt-out', patientId: patient.id }, store.logMessage);
    store.save();
    return { ok: true, action: 'unsubscribed', patientId: patient.id };
  }

  if (parsed.type === 'start') {
    patient.subscribed = true;
    store.timeline(patient, 'Subscribed via START keyword');
    await applink.subscription({ phone: patient.phone, action: 'subscribe' }, store.logMessage);
    await applink.sendSms({ to: patient.phone, message: T.started(), kind: 'opt-in', patientId: patient.id }, store.logMessage);
    store.save();
    return { ok: true, action: 'subscribed', patientId: patient.id };
  }

  if (parsed.type === 'red-flag') {
    patient.pendingCheckin = null;
    const alert = {
      id: `alert_${Date.now()}`,
      at: new Date().toISOString(),
      patientId: patient.id,
      patientName: patient.name,
      phone: patient.phone,
      symptom: parsed.symptom,
      status: 'open',
    };
    state.alerts.unshift(alert);
    store.timeline(patient, `RED FLAG reported: ${parsed.symptom} — care team alerted`);
    await applink.sendSms(
      { to: applink.config.careTeamPhone, message: T.careTeamAlert(patient, parsed.symptom), kind: 'care-team-alert', patientId: patient.id },
      store.logMessage
    );
    await applink.sendSms(
      { to: patient.phone, message: T.reassuranceAlert(), kind: 'reassurance', patientId: patient.id },
      store.logMessage
    );
    store.save();
    return { ok: true, action: 'red-flag', symptom: parsed.symptom, alertId: alert.id, patientId: patient.id };
  }

  if (parsed.type === 'ok') {
    patient.pendingCheckin = null;
    store.timeline(patient, 'Symptom check-in: no fever reported');
    await applink.sendSms(
      { to: patient.phone, message: T.reassuranceOk(), kind: 'reassurance', patientId: patient.id },
      store.logMessage
    );
    store.save();
    return { ok: true, action: 'checkin-ok', patientId: patient.id };
  }

  store.timeline(patient, `Inbound SMS (unparsed): "${text}"`);
  store.save();
  return { ok: true, action: 'logged', patientId: patient.id };
}

// ---------- USSD menu ----------
async function handleUssd(phone, input) {
  const patient = store.findPatient(phone);
  const choice = String(input || '').trim();
  const reply = (text, end) => ({ phone, input: choice, text, sessionEnd: Boolean(end) });

  if (!patient) return reply('OncoAgent SMS: এই নম্বরটি নিবন্ধিত নয়। হাসপাতালে যোগাযোগ করুন।', true);

  if (!choice) {
    return reply(
      `OncoAgent SMS\n${patient.name}\n1. পরবর্তী অ্যাপয়েন্টমেন্ট\n2. রিপোর্টের অবস্থা\n3. আজকের ওষুধ\n4. কলব্যাক চাই`,
      false
    );
  }
  switch (choice) {
    case '1':
      return reply(`আপনার পরবর্তী অ্যাপয়েন্টমেন্ট: ${patient.nextAppointment}`, true);
    case '2':
      return reply(`রিপোর্ট: ${patient.reportStatus}`, true);
    case '3':
      return reply(`আজকের ওষুধ: ${patient.medicine}`, true);
    case '4': {
      const alert = {
        id: `alert_${Date.now()}`,
        at: new Date().toISOString(),
        patientId: patient.id,
        patientName: patient.name,
        phone: patient.phone,
        symptom: 'callback requested via USSD',
        status: 'open',
      };
      state.alerts.unshift(alert);
      store.timeline(patient, 'Callback requested via USSD');
      await applink.sendSms(
        { to: applink.config.careTeamPhone, message: `CALLBACK: ${patient.name} (${patient.phone}) requested a callback via USSD. — OncoAgent SMS`, kind: 'care-team-alert', patientId: patient.id },
        store.logMessage
      );
      store.save();
      return reply('ধন্যবাদ। কেয়ার টিম শীঘ্রই আপনাকে ফোন করবে।', true);
    }
    default:
      return reply('ভুল নম্বর। আবার চেষ্টা করুন: 1 অ্যাপয়েন্টমেন্ট, 2 রিপোর্ট, 3 ওষুধ, 4 কলব্যাক', false);
  }
}

// ---------- HTTP plumbing ----------
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { return resolve(JSON.parse(data)); } catch { /* form-encoded */ }
      const params = new URLSearchParams(data);
      resolve(Object.fromEntries(params.entries()));
    });
  });
}

const dashboardHtml = () =>
  fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const route = `${req.method} ${url.pathname}`;
  try {
    if (route === 'GET /' || route === 'GET /index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(dashboardHtml());
    }

    if (route === 'GET /api/state') {
      return sendJson(res, 200, {
        mode: applink.live ? 'applink-live' : 'mock',
        careTeamPhone: applink.config.careTeamPhone,
        patients: state.patients,
        alerts: state.alerts,
        messages: state.messages.slice(0, 100),
      });
    }

    if (route === 'POST /api/patients') {
      const b = await readBody(req);
      if (!b.name || !b.phone) return sendJson(res, 400, { error: 'name and phone are required' });
      const patient = {
        id: `pat_${Date.now()}`,
        name: b.name,
        phone: b.phone,
        diagnosis: b.diagnosis || 'Demo case',
        nextAppointment: b.nextAppointment || '',
        medicine: b.medicine || '',
        reportStatus: b.reportStatus || 'No pending report',
        subscribed: true,
        pendingCheckin: null,
        timeline: [{ at: new Date().toISOString(), event: 'Enrolled via dashboard (synthetic patient)' }],
      };
      state.patients.unshift(patient);
      await applink.subscription({ phone: patient.phone, action: 'subscribe' }, store.logMessage);
      await applink.sendSms(
        { to: patient.phone, message: T.welcome(patient), kind: 'welcome', patientId: patient.id },
        store.logMessage
      );
      store.save();
      return sendJson(res, 201, { ok: true, patient });
    }

    const patientAction = url.pathname.match(/^\/api\/patients\/([^/]+)\/(reminder|checkin)$/);
    if (req.method === 'POST' && patientAction) {
      const patient = store.findPatient(decodeURIComponent(patientAction[1]));
      if (!patient) return sendJson(res, 404, { error: 'patient not found' });
      if (!patient.subscribed) return sendJson(res, 409, { error: 'patient unsubscribed (STOP)' });
      if (patientAction[2] === 'reminder') {
        const msg = await applink.sendSms(
          { to: patient.phone, message: T.reminder(patient), kind: 'reminder', patientId: patient.id },
          store.logMessage
        );
        store.timeline(patient, 'Reminder SMS sent');
        store.save();
        return sendJson(res, 200, { ok: true, message: msg });
      }
      patient.pendingCheckin = { symptom: 'fever', askedAt: new Date().toISOString() };
      const msg = await applink.sendSms(
        { to: patient.phone, message: T.checkin(), kind: 'checkin', patientId: patient.id },
        store.logMessage
      );
      store.timeline(patient, 'Symptom check-in SMS sent (fever?)');
      store.save();
      return sendJson(res, 200, { ok: true, message: msg });
    }

    const alertAck = url.pathname.match(/^\/api\/alerts\/([^/]+)\/ack$/);
    if (req.method === 'POST' && alertAck) {
      const alert = state.alerts.find((a) => a.id === decodeURIComponent(alertAck[1]));
      if (!alert) return sendJson(res, 404, { error: 'alert not found' });
      alert.status = 'acknowledged';
      alert.acknowledgedAt = new Date().toISOString();
      store.save();
      return sendJson(res, 200, { ok: true, alert });
    }

    // Applink inbound SMS webhook (also used by the dashboard simulator).
    // Accepts Applink-style fields (sourceAddress/message) or {from, text}.
    if (route === 'POST /webhooks/sms' || route === 'POST /api/inbound') {
      const b = await readBody(req);
      const from = b.from || b.sourceAddress || b.msisdn || b.phone || '';
      const text = b.text || b.message || b.body || '';
      if (!from || !text) return sendJson(res, 400, { error: 'from and text are required' });
      const result = await handleInboundSms(from, text);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    // USSD session endpoint. Accepts {phone|msisdn|sourceAddress, input|message}.
    // Returns JSON; add ?format=text for CON/END plain-text style.
    if (route === 'POST /ussd' || route === 'GET /ussd') {
      const b = req.method === 'POST' ? await readBody(req) : {};
      const phone = b.phone || b.msisdn || b.sourceAddress || url.searchParams.get('phone') || '';
      const input = b.input ?? b.message ?? url.searchParams.get('input') ?? '';
      const result = await handleUssd(phone, input);
      if (url.searchParams.get('format') === 'text') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`${result.sessionEnd ? 'END' : 'CON'} ${result.text}`);
      }
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: 'not found', route });
  } catch (err) {
    return sendJson(res, 500, { error: String(err.message || err) });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`OncoAgent SMS listening on http://localhost:${PORT}`);
    console.log(`Applink mode: ${applink.live ? 'LIVE' : 'MOCK (no credentials — messages logged to dashboard)'}`);
  });
}

module.exports = { server, handleInboundSms, handleUssd, parseReply };
