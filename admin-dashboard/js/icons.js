// Icons, drawn on a 24-unit grid. Outline by default; solid for the vehicle
// symbols, which have to read at 14 pixels on a map.

const SVG = 'http://www.w3.org/2000/svg';

const OUTLINE = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14M16.2 16.2L20.5 20.5',
  close: 'M6 6l12 12M18 6L6 18',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  signout: 'M14 4H5v16h9M10 12h11M17.5 8.5L21 12l-3.5 3.5',
  message: 'M4 10v4h3l8 4.5v-13L7 10zM18.5 9a4 4 0 0 1 0 6',
  follow: 'M12 5a7 7 0 1 0 0 14a7 7 0 0 0 0-14M12 2v5M12 17v5M2 12h5M17 12h5',
  heat: 'M12 3l9 5-9 5-9-5zM4 13l8 4.5L20 13M4 17l8 4.5L20 17',
  chevron: 'M9 5l7 7-7 7',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  belloff: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4M4 3l16 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  download: 'M12 4v11M7.5 11L12 15.5 16.5 11M5 20h14',
};
const SOLID = {
  play: 'M7 4.5v15l13-7.5z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  AMBULANCE: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  POLICE: 'M12 2l8.5 3v6.5c0 5-3.4 8.7-8.5 10.5-5.1-1.8-8.5-5.5-8.5-10.5V5z',
  FIRE: 'M12.5 2c.6 4.2 6.5 6.3 6.5 12a7 7 0 0 1-14 0c0-2.9 1.6-4.6 2.7-6.3.5 1.7 1.2 2.5 2.2 2.8C9.8 7 10.8 4 12.5 2z',
  NORMAL: 'M6.5 4h11l2.7 6.5V20h-3.4v-2.3H7.2V20H3.8v-9.5zM7.9 6.2l-1.6 4h11.4l-1.6-4z',
};

export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  const solid = SOLID[name];
  path.setAttribute('d', solid ?? OUTLINE[name] ?? '');
  path.setAttribute('fill', solid ? 'currentColor' : 'none');
  if (solid) {
    path.setAttribute('fill-rule', 'evenodd');
  } else {
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
  }
  svg.append(path);
  return svg;
}

export const vehicleIcon = (vehicle) => icon(SOLID[vehicle?.vehicle_type] ? vehicle.vehicle_type : 'NORMAL');
