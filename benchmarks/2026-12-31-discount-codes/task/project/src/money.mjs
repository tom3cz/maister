/** `percent` of `cents`, rounded half up to a whole cent. */
export function percentOf(cents, percent) {
  return Math.floor((cents * percent) / 100 + 0.5);
}

/** 1230 -> "12.30" */
export function format(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
