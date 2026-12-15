/**
 * Solar and lunar ephemeris — NOAA/Meeus algorithms, zero network, zero dependency (ADR-0001).
 *
 * This is the always-available day-0 source: when every network feed is CORS-blocked, sunrise,
 * sunset, and the moon phase are still computable locally from pure astronomy. The sunrise/sunset
 * math is the NOAA Solar Calculator's formulation of Meeus (public domain); the moon phase is the
 * mean-synodic approximation from a known new-moon epoch. All inputs are absolute epoch
 * milliseconds — no ambient clock read, so results are deterministic and byte-identical on replay.
 */

const MS_PER_DAY = 86_400_000;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export interface SunTimes {
  readonly sunriseEpochMs: number;
  readonly sunsetEpochMs: number;
}

/** Julian Day for an epoch-ms instant (Meeus eq. 7.1, Gregorian). */
const toJulianDay = (epochMs: number): number => epochMs / MS_PER_DAY + 2_440_587.5;

/** Julian centuries since J2000.0 for a Julian Day. */
const julianCentury = (jd: number): number => (jd - 2_451_545) / 36_525;

/** Geometric mean longitude of the Sun (deg, 0..360). */
const meanLongitude = (t: number): number => {
  const l = (280.46646 + t * (36_000.76983 + t * 0.0003032)) % 360;
  return l < 0 ? l + 360 : l;
};

/** Geometric mean anomaly of the Sun (deg). */
const meanAnomaly = (t: number): number => 357.52911 + t * (35_999.05029 - 0.0001537 * t);

/** Eccentricity of Earth's orbit. */
const eccentricity = (t: number): number => 0.016708634 - t * (0.000042037 + 0.0000001267 * t);

/** Sun's equation of centre (deg). */
const equationOfCentre = (t: number, m: number): number =>
  Math.sin(m * DEG) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
  Math.sin(2 * m * DEG) * (0.019993 - 0.000101 * t) +
  Math.sin(3 * m * DEG) * 0.000289;

/** Mean obliquity of the ecliptic, corrected (deg). */
const obliquityCorrected = (t: number): number => {
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const e0 = 23 + (26 + seconds / 60) / 60;
  const omega = 125.04 - 1934.136 * t;
  return e0 + 0.00256 * Math.cos(omega * DEG);
};

/** Sun declination (deg) for a Julian century. */
const sunDeclination = (t: number): number => {
  const trueLong = meanLongitude(t) + equationOfCentre(t, meanAnomaly(t));
  const omega = 125.04 - 1934.136 * t;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG);
  const oblCorr = obliquityCorrected(t);
  return Math.asin(Math.sin(oblCorr * DEG) * Math.sin(appLong * DEG)) * RAD;
};

/** Equation of time (minutes) for a Julian century. */
const equationOfTime = (t: number): number => {
  const epsilon = obliquityCorrected(t);
  const l0 = meanLongitude(t);
  const e = eccentricity(t);
  const m = meanAnomaly(t);
  const y = Math.tan((epsilon / 2) * DEG) ** 2;
  const eqTime =
    y * Math.sin(2 * l0 * DEG) -
    2 * e * Math.sin(m * DEG) +
    4 * e * y * Math.sin(m * DEG) * Math.cos(2 * l0 * DEG) -
    0.5 * y * y * Math.sin(4 * l0 * DEG) -
    1.25 * e * e * Math.sin(2 * m * DEG);
  return RAD * eqTime * 4; // radians → minutes of time
};

/**
 * Compute sunrise and sunset (as epoch-ms instants) for the UTC calendar day containing
 * `dateEpochMs`, at the given latitude/longitude. Uses the standard −0.833° solar-centre altitude
 * (refraction + semidiameter). Accurate to within a couple of minutes for mid-latitudes.
 */
export const sunTimes = (dateEpochMs: number, lat: number, lon: number): SunTimes => {
  // Midnight UTC of the queried day, as a day-fraction anchor.
  const dayStart = Math.floor(dateEpochMs / MS_PER_DAY) * MS_PER_DAY;
  // Evaluate the solar quantities at solar noon of the day for stability.
  const tNoon = julianCentury(toJulianDay(dayStart + MS_PER_DAY / 2));
  const decl = sunDeclination(tNoon);
  const eqTime = equationOfTime(tNoon);

  // Hour angle (deg) for the −0.833° altitude.
  const zenith = 90.833;
  const cosH =
    (Math.cos(zenith * DEG) - Math.sin(lat * DEG) * Math.sin(decl * DEG)) /
    (Math.cos(lat * DEG) * Math.cos(decl * DEG));

  // Polar day / polar night: clamp to a defined result rather than NaN.
  const clamped = Math.max(-1, Math.min(1, cosH));
  const hourAngle = Math.acos(clamped) * RAD; // deg

  // Solar-noon offset in minutes from UTC midnight: 720 − 4·lon − eqTime.
  const solarNoonMin = 720 - 4 * lon - eqTime;
  const sunriseMin = solarNoonMin - hourAngle * 4;
  const sunsetMin = solarNoonMin + hourAngle * 4;

  return {
    sunriseEpochMs: dayStart + Math.round(sunriseMin * 60_000),
    sunsetEpochMs: dayStart + Math.round(sunsetMin * 60_000),
  };
};

// Reference new moon: 2000-01-06 18:14 UTC (Meeus). Mean synodic month = 29.530588853 days.
const NEW_MOON_EPOCH_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
const SYNODIC_MONTH_MS = 29.530588853 * MS_PER_DAY;

/**
 * Moon phase as a fraction in [0, 1): 0 = new, 0.5 = full, approaching 1 = waning back to new.
 * Mean-synodic approximation (no perturbations) — good to ~a day, which is ample for a phase name.
 */
export const moonPhase = (dateEpochMs: number): number => {
  const elapsed = dateEpochMs - NEW_MOON_EPOCH_MS;
  const phase = (elapsed % SYNODIC_MONTH_MS) / SYNODIC_MONTH_MS;
  return phase < 0 ? phase + 1 : phase;
};
