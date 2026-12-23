// Alerts and whether they landed.
//
// The app writes a receipt the moment an alert reaches it while open. One
// delivered to a closed app by push leaves none, so a missing receipt means
// "not yet seen", never "failed" (see deliveryStatus in console-math.js).

import { supabase } from './backend.js';
import { changed, log, plateFor, state } from './store.js';

const COLUMNS = 'id, created_by, vehicle_id, category, severity, message, created_at, expires_at';
const RECENT_MS = 2 * 3_600_000;

function record(id) {
  if (!state.alerts.has(id)) state.alerts.set(id, { alert: null, receipts: new Map() });
  return state.alerts.get(id);
}

export function onAlert(alert) {
  record(alert.id).alert = alert;
  log({
    key: `alert-${alert.id}`,
    title: alert.created_by ? 'Alert sent' : 'Driver alerted automatically',
    detail: alert.vehicle_id ? alert.message : `To the whole fleet: ${alert.message}`,
    vehicleId: alert.vehicle_id,
    at: alert.created_at,
  });
  changed('alerts');
}

export function onReceipt({ alert_id: id, vehicle_id: vehicleId, acknowledged_at: at }) {
  // May arrive before the alert itself; it is kept for when that does.
  const rec = record(id);
  const isNew = !rec.receipts.has(vehicleId);
  rec.receipts.set(vehicleId, at);
  // One line per vehicle for a broadcast would bury everything else; its count
  // is shown with the alert instead.
  if (isNew && state.mine.has(id) && rec.alert?.vehicle_id) {
    log({ key: `receipt-${id}-${vehicleId}`, title: 'Alert received', detail: rec.alert.message, vehicleId, at });
  }
  changed('alerts');
}

/** The last two hours, so a console opened after sending shows what landed. */
export async function loadRecentAlerts() {
  const { data, error } = await supabase
    .from('alerts')
    .select(COLUMNS)
    .gte('created_at', new Date(Date.now() - RECENT_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !data?.length) return;
  data.forEach((alert) => (record(alert.id).alert = alert));
  const { data: receipts } = await supabase
    .from('alert_receipts')
    .select('alert_id, vehicle_id, acknowledged_at')
    .in('alert_id', data.map((a) => a.id));
  (receipts ?? []).forEach((r) => record(r.alert_id).receipts.set(r.vehicle_id, r.acknowledged_at));
  changed('alerts');
}

export async function sendAlert({ vehicleId, category, severity, message }) {
  const { data, error } = await supabase
    .from('alerts')
    .insert({ created_by: state.uid, vehicle_id: vehicleId || null, category, severity, message })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  state.mine.add(data.id);
  onAlert(data);
}

/** Newest first. For one vehicle, broadcasts count: it received those too. */
export function recentAlerts({ vehicleId = null, fromOperators = false } = {}) {
  return [...state.alerts.values()]
    .filter(({ alert }) => alert
      && Date.now() - Date.parse(alert.created_at) < RECENT_MS
      && (!fromOperators || alert.created_by)
      && (!vehicleId || !alert.vehicle_id || alert.vehicle_id === vehicleId))
    .sort((a, b) => b.alert.id - a.alert.id);
}

export const recipientOf = (alert) => (alert.vehicle_id ? plateFor(alert.vehicle_id) : 'Whole fleet');
