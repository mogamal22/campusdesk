// Display names for stored values, and the client copy of the status rules.
// The server is the authority; this copy only lets the interface offer sensible choices.
export const CATEGORY_LABELS = {
  wifi: 'Wi-Fi and network',
  account: 'Account and password',
  printing: 'Printing',
  software: 'Software',
  hardware: 'Hardware',
  other: 'Something else',
};
export const PRIORITY_LABELS = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const STATUS_LABELS = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
export const NEXT_STATUS = { open: ['in_progress'], in_progress: ['resolved'], resolved: [] };

// The database stores UTC like "2026-11-02 09:30:00".
export function formatDate(sqliteDate) {
  const date = new Date(sqliteDate.replace(' ', 'T') + 'Z');
  return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
