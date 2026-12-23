// Emergency access: which vehicles may open a green corridor.
//
// A driver cannot grant it to themselves - a database trigger refuses - so a
// named operator does it here, and every change is recorded in emergency_grants.
// This lists registered vehicles, not the live fleet, so one that has never
// started a shift can still be authorized.

import { formatSeen } from '../../console-math.js';
import { supabase } from '../backend.js';
import { corridorOf } from '../corridors.js';
import { button, confirmButton, el, plateEl, select } from '../dom.js';
import { driverOf, plateOf } from '../fleet.js';
import { vehicleIcon } from '../icons.js';
import { loadDirectory } from '../live.js';
import { log, state } from '../store.js';
import { panelHead } from './head.js';

const TYPES = [['NORMAL', 'Ordinary vehicle'], ['AMBULANCE', 'Ambulance'], ['POLICE', 'Police'], ['FIRE', 'Fire engine']];

export function mountAccess(root) {
  const body = el('div', {}, [el('p', { class: 'muted', text: 'Loading…' })]);
  root.append(
    panelHead('Emergency access'),
    el('p', { class: 'muted', text: 'An authorized vehicle can open a green corridor. Drivers cannot grant this themselves, and every change is recorded against your account.' }),
    body,
  );

  function row(vehicle, changedAt) {
    const authorized = !!vehicle.is_emergency_authorized;
    const type = select(TYPES, vehicle.vehicle_type);
    type.setAttribute('aria-label', `Type of ${plateOf(vehicle)}`);
    const problem = el('p', { class: 'warn small', role: 'alert' });

    const set = async (node) => {
      node.disabled = true;
      problem.textContent = '';
      const { error } = await supabase.rpc('set_emergency_authorization', {
        p_vehicle_id: vehicle.id, p_authorized: !authorized, p_vehicle_type: type.value,
      });
      if (error) {
        problem.textContent = `Not changed. ${error.message}`;
        node.disabled = false;
        return;
      }
      log({ title: authorized ? 'Emergency access revoked' : 'Emergency access granted', vehicleId: vehicle.id });
      await loadDirectory();
      await render();
    };
    const action = authorized
      // Revoking also closes a corridor the vehicle has open.
      ? confirmButton('Revoke', corridorOf(vehicle.id) ? 'Closes its corridor. Confirm' : 'Press again to revoke', set)
      : button('Authorize', (e) => set(e.currentTarget));

    return el('li', { class: 'entry' }, [
      el('div', { class: 'act-head' }, [
        plateEl(plateOf(vehicle)),
        authorized && el('span', { class: 'emergency-tag small' }, [vehicleIcon(vehicle), el('span', { text: 'Authorized' })]),
      ]),
      el('p', { class: 'small', text: `${driverOf(vehicle)}${changedAt ? `, changed ${formatSeen(changedAt)}` : ''}` }),
      el('div', { class: 'access-actions' }, [type, action]),
      problem,
    ]);
  }

  async function render() {
    const { data } = await supabase
      .from('emergency_grants')
      .select('vehicle_id, authorized, at')
      .order('at', { ascending: false })
      .limit(200);
    if (!root.contains(body)) return;
    const latest = new Map();
    (data ?? []).forEach((g) => latest.has(g.vehicle_id) || latest.set(g.vehicle_id, g.at));
    // Those with access first: that is the list worth checking.
    const vehicles = [...state.vehicles.values()]
      .sort((a, b) => Number(!!b.is_emergency_authorized) - Number(!!a.is_emergency_authorized));
    body.replaceChildren(vehicles.length
      ? el('ul', { class: 'plain-list' }, vehicles.map((v) => row(v, latest.get(v.id))))
      : el('p', { class: 'muted', text: 'No vehicle is registered yet.' }));
  }

  loadDirectory().then((error) => {
    if (error) body.replaceChildren(el('p', { class: 'warn', text: `Could not load the vehicles. ${error.message}` }));
    else render();
  });
}
