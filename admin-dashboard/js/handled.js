// "I have this one." Shared by every operator, through the database: see
// supabase/migrations/20261223000029_attention_handled.sql.

import { supabase } from './backend.js';
import { changed, log, state } from './store.js';

export async function loadHandled() {
  if (!state.isOperator) return; // a driver is shown none of these
  const { data, error } = await supabase.from('attention_handled').select('vehicle_id, up_to');
  if (error) return log({ tone: 'warn', title: 'Could not load what was handled', detail: error.message });
  state.handled = new Map(data.map((h) => [h.vehicle_id, Date.parse(h.up_to)]));
  return changed('events');
}

export function onHandled({ eventType, new: row, old }) {
  if (eventType === 'DELETE') {
    state.handled.delete(old.vehicle_id);
  } else {
    state.handled.set(row.vehicle_id, Date.parse(row.up_to));
    log({ key: `handled-${row.vehicle_id}-${row.up_to}`, title: 'Marked handled', vehicleId: row.vehicle_id });
  }
  changed('events');
}

/** `at` is the newest moment the card covered, so nothing unseen is put away. */
export async function markHandled(vehicleId, at) {
  const { error } = await supabase.from('attention_handled').upsert({ vehicle_id: vehicleId, up_to: new Date(at).toISOString() });
  if (error) throw new Error(error.message);
  state.handled.set(vehicleId, at);
  changed('events');
}

export async function undoHandled(vehicleId) {
  const { error } = await supabase.from('attention_handled').delete().eq('vehicle_id', vehicleId);
  if (error) throw new Error(error.message);
  state.handled.delete(vehicleId);
  changed('events');
}
