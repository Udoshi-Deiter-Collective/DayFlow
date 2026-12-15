/**
 * Hand-rolled structural guards for the Signal envelope (ADR-0001: no schema library in core).
 *
 * These are the V5 input-validation control at the core boundary (threat T-02-01): an untrusted
 * connector payload is only allowed to become a Signal once every required field is present and
 * correctly typed, the discriminated `value.kind` is one of the nine members, money carries an
 * integer `minor` plus a non-empty `currency`, confidence sits in [0, 1], and `dimensions` is a
 * flat string→string record. Narrowing is done with typeof checks — no dependency, no reflection.
 */

import type { Signal, SignalValue } from './envelope.js';
import { SIGNAL_VALUE_KINDS } from './envelope.js';

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

const isStringArray = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((v) => typeof v === 'string');

/** A flat record whose every value is a string (low-cardinality tags). */
const isStringRecord = (x: unknown): x is Record<string, string> =>
  isRecord(x) && Object.values(x).every((v) => typeof v === 'string');

const FETCHED_VIA = new Set(['device', 'relay', 'webhook', 'manual', 'derived']);

/** Narrows `x` to a SignalValue, rejecting malformed discriminants and payloads. */
export const isSignalValue = (x: unknown): x is SignalValue => {
  if (!isRecord(x)) {
    return false;
  }
  const kind = x['kind'];
  if (typeof kind !== 'string' || !(SIGNAL_VALUE_KINDS as readonly string[]).includes(kind)) {
    return false;
  }
  switch (kind) {
    case 'scalar':
      return isFiniteNumber(x['n']);
    case 'money':
      // Integer minor units + a non-empty currency. Float money is a defect class (PRD §6.3).
      return (
        isFiniteNumber(x['minor']) &&
        Number.isInteger(x['minor']) &&
        typeof x['currency'] === 'string' &&
        x['currency'].length > 0
      );
    case 'duration':
      return isFiniteNumber(x['ms']);
    case 'enum':
      return typeof x['v'] === 'string' && isStringArray(x['domain']);
    case 'bool':
      return typeof x['v'] === 'boolean';
    case 'interval':
      return typeof x['startsAt'] === 'string' && typeof x['endsAt'] === 'string';
    case 'geo':
      return (
        isFiniteNumber(x['lat']) &&
        isFiniteNumber(x['lon']) &&
        (x['accuracyM'] === undefined || isFiniteNumber(x['accuracyM']))
      );
    case 'text':
      return typeof x['v'] === 'string' && typeof x['truncated'] === 'boolean';
    case 'ref':
      return (
        typeof x['uri'] === 'string' &&
        typeof x['title'] === 'string' &&
        (x['mime'] === undefined || typeof x['mime'] === 'string')
      );
    default:
      return false;
  }
};

const isProvenance = (x: unknown): boolean => {
  if (!isRecord(x)) {
    return false;
  }
  if (typeof x['connector'] !== 'string' || typeof x['connectorVersion'] !== 'string') {
    return false;
  }
  if (typeof x['fetchedVia'] !== 'string' || !FETCHED_VIA.has(x['fetchedVia'])) {
    return false;
  }
  if (x['upstreamId'] !== undefined && typeof x['upstreamId'] !== 'string') {
    return false;
  }
  return true;
};

/** Narrows `x` to a Signal, the first structural checkpoint for untrusted payloads (T-02-01). */
export const isSignal = (x: unknown): x is Signal => {
  if (!isRecord(x)) {
    return false;
  }
  if (
    typeof x['id'] !== 'string' ||
    typeof x['sourceId'] !== 'string' ||
    typeof x['streamKey'] !== 'string' ||
    typeof x['observedAt'] !== 'string' ||
    typeof x['ingestedAt'] !== 'string'
  ) {
    return false;
  }
  if (!isSignalValue(x['value'])) {
    return false;
  }
  if (x['unit'] !== null && typeof x['unit'] !== 'string') {
    return false;
  }
  if (!isStringRecord(x['dimensions'])) {
    return false;
  }
  if (!isProvenance(x['provenance'])) {
    return false;
  }
  if (!isFiniteNumber(x['confidence']) || x['confidence'] < 0 || x['confidence'] > 1) {
    return false;
  }
  if (x['ttlSeconds'] !== null && !isFiniteNumber(x['ttlSeconds'])) {
    return false;
  }
  if (!isFiniteNumber(x['schemaVersion'])) {
    return false;
  }
  return true;
};
