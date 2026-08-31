const chrono = require('chrono-node');

const TZ_RE = /^(Z|[+-]\d{2}:\d{2})$/;

const CURATED_ZONES = [
  { name: 'Eastern Time (US)', value: 'America/New_York' },
  { name: 'Central Time (US)', value: 'America/Chicago' },
  { name: 'Mountain Time (US)', value: 'America/Denver' },
  { name: 'Pacific Time (US)', value: 'America/Los_Angeles' },
  { name: 'UTC', value: 'UTC' },
];

// Intl.supportedValuesOf('timeZone') only lists canonical IANA ids — it
// excludes 'UTC' itself and legacy aliases, even though Intl.DateTimeFormat
// accepts them fine. Validate by construction instead.
function isValidIanaZone(tz) {
  try {
    // eslint-disable-next-line no-new
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function legacyOffsetMinutes(tz) {
  if (tz === 'Z') return 0;
  const sign = tz[0] === '-' ? -1 : 1;
  const [hh, mm] = tz.slice(1).split(':').map(Number);
  return sign * (hh * 60 + mm);
}

function ianaOffsetMinutes(tz, at) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(at);
  const gmt = parts.find((p) => p.type === 'timeZoneName').value; // e.g. "GMT-4", "GMT+5:30", "GMT"
  const match = gmt.match(/GMT([+-]\d{1,2})(?::(\d{2}))?/);
  if (!match) return 0;
  const hh = Number(match[1]);
  const mm = Number(match[2] || 0);
  return (hh < 0 ? -1 : 1) * (Math.abs(hh) * 60 + mm);
}

function offsetMinutesToLabel(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

// Resolves a legacy fixed offset (Z / ±HH:MM) or an IANA zone id to a UTC
// offset in minutes. For IANA zones, the offset is computed once "now" and
// reused for every candidate time in a poll — a poll made in January
// proposing a June date in a DST-observing zone can be off by an hour right
// at the DST boundary. Pre-existing limitation (one shared timezone field
// for the whole poll); not solved here.
function resolveOffsetMinutes(tz, at = new Date()) {
  if (typeof tz !== 'string') return null;
  if (TZ_RE.test(tz)) return legacyOffsetMinutes(tz);
  if (isValidIanaZone(tz)) return ianaOffsetMinutes(tz, at);
  return null;
}

// forwardDate: true so relative terms like "friday" resolve to the next
// occurrence, since candidate times are always future proposals.
function parseCandidateTime(text, offsetMinutes, at = new Date()) {
  if (typeof text !== 'string' || !text.trim() || typeof offsetMinutes !== 'number') return null;
  return chrono.parseDate(text, { instant: at, timezone: offsetMinutes }, { forwardDate: true });
}

function buildTimezoneChoices(focused = '') {
  const q = focused.trim().toLowerCase();
  return CURATED_ZONES.filter((z) => !q || z.name.toLowerCase().includes(q) || z.value.toLowerCase().includes(q))
    .slice(0, 25)
    .map((z) => ({
      name: `${z.name} — currently ${offsetMinutesToLabel(resolveOffsetMinutes(z.value))}`,
      value: z.value,
    }));
}

module.exports = {
  CURATED_ZONES,
  isValidIanaZone,
  resolveOffsetMinutes,
  parseCandidateTime,
  buildTimezoneChoices,
};
