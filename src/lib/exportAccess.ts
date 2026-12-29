// Whether the signed-in person may download or print data (the "Export & download" right).
// Set by AuthProvider; every export helper checks it, so a button that slips through still stops.
let allowed = true;

export function setExportAllowed(value: boolean): void {
  allowed = value;
}

/** True when exporting may go ahead; otherwise tells the person why and returns false. */
export function exportPermitted(): boolean {
  if (allowed) return true;
  window.alert('Your role can’t download or print data. Ask the owner to turn on “Export & download” for you.');
  return false;
}
