// Keep current Canadian resort dates consistent on runtimes with older ICU tzdata.
// Alberta: https://www.alberta.ca/albertas-new-time-system-abt
// BC: https://news.gov.bc.ca/releases/2026AG0013-000209
// Before November 2026, retain the runtime's historical IANA rules.
const tz = require("date-fns-tz");
function zoneAt(zone, value) {
  const date =
    typeof value === "string"
      ? value.slice(0, 10)
      : new Date(value).toISOString().slice(0, 10);
  if (date >= "2026-11-01") {
    if (zone === "America/Edmonton") return "Etc/GMT+6";
    if (zone === "America/Vancouver") return "Etc/GMT+7";
  }
  return zone;
}
const formatInTimeZone = (date, zone, format, ...args) =>
  tz.formatInTimeZone(date, zoneAt(zone, date), format, ...args);
const fromZonedTime = (date, zone, ...args) =>
  tz.fromZonedTime(date, zoneAt(zone, date), ...args);
function ageCheck(value, now) {
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value || ""))
    throw Error("Ambiguous source timestamp");
  const age = (+now - Date.parse(value)) / 3600000;
  if (!Number.isFinite(age) || age < -0.25 || age > 30)
    throw Error("Stale or future source timestamp");
}
module.exports = { ageCheck, zoneAt, formatInTimeZone, fromZonedTime };
