'use strict';
/**
 * Tiny JSON-file store. Seeds 3 clearly fictional (synthetic) patients on
 * first run. State persists to data.json next to server.js (gitignored).
 * Set DATA_FILE to override the path, or STORE=memory for ephemeral runs.
 */
const fs = require('fs');
const path = require('path');

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, '..', 'data.json');
const MEMORY = process.env.STORE === 'memory';

function seed() {
  const now = new Date();
  const inDays = (d) => new Date(now.getTime() + d * 864e5).toISOString().slice(0, 10);
  return {
    patients: [
      {
        id: 'pat_001',
        name: 'Synthetic Patient A (fictional)',
        phone: '+8801700000001',
        diagnosis: 'Demo case — chemotherapy cycle 3',
        nextAppointment: inDays(2),
        medicine: 'Demo medicine, 1 tablet after breakfast',
        reportStatus: 'Blood report ready at hospital desk',
        subscribed: true,
        pendingCheckin: null,
        timeline: [{ at: now.toISOString(), event: 'Enrolled (synthetic seed patient)' }],
      },
      {
        id: 'pat_002',
        name: 'Synthetic Patient B (fictional)',
        phone: '+8801700000002',
        diagnosis: 'Demo case — post-surgery follow-up',
        nextAppointment: inDays(5),
        medicine: 'Demo medicine, 1 tablet at night',
        reportStatus: 'Biopsy report expected in 3 days',
        subscribed: true,
        pendingCheckin: null,
        timeline: [{ at: now.toISOString(), event: 'Enrolled (synthetic seed patient)' }],
      },
      {
        id: 'pat_003',
        name: 'Synthetic Patient C (fictional)',
        phone: '+8801700000003',
        diagnosis: 'Demo case — radiotherapy week 2',
        nextAppointment: inDays(1),
        medicine: 'Demo medicine, 2 tablets after lunch',
        reportStatus: 'No pending report',
        subscribed: true,
        pendingCheckin: null,
        timeline: [{ at: now.toISOString(), event: 'Enrolled (synthetic seed patient)' }],
      },
    ],
    alerts: [],
    messages: [],
  };
}

let state;
if (!MEMORY && fs.existsSync(DATA_FILE)) {
  try {
    state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    state = seed();
  }
} else {
  state = seed();
}

function save() {
  if (MEMORY) return;
  fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
}

function logMessage(entry) {
  state.messages.unshift(entry);
  if (state.messages.length > 500) state.messages.length = 500;
  save();
}

function findPatient(idOrPhone) {
  const norm = (p) => String(p || '').replace(/[\s-]/g, '');
  return state.patients.find(
    (p) => p.id === idOrPhone || norm(p.phone) === norm(idOrPhone) ||
      norm(p.phone).endsWith(norm(idOrPhone).slice(-10))
  );
}

function timeline(patient, event) {
  patient.timeline.unshift({ at: new Date().toISOString(), event });
}

module.exports = { state, save, logMessage, findPatient, timeline };
