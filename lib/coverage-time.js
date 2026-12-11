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
module.exports = { zoneAt, formatInTimeZone, fromZonedTime };
