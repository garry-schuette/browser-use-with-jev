import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlights, eligibleFlights, flightReportActions, verifyFlightReport } from '../examples/flight-goal.mjs';

const flights = [
  { flightNumber: '43', airline: 'Virgin America', departure: '1:43 AM', arrival: '9:45 PM', price: 472.56 },
  { flightNumber: '234', airline: 'United Airlines', departure: '7:43 AM', arrival: '10:45 PM', price: 432.98 },
  { flightNumber: '9696', airline: 'Aer Lingus', departure: '5:27 AM', arrival: '8:22 PM', price: 200.98 },
  { flightNumber: '12', airline: 'Virgin America', departure: '11:23 AM', arrival: '1:45 PM', price: 765.32 },
  { flightNumber: '4346', airline: 'Lufthansa', departure: '1:45 AM', arrival: '8:34 PM', price: 233.98 },
];
const route = { from: 'Boston', to: 'London' };
const constraints = { departureAfter: '08:00', arrivalBefore: '18:00', maxPrice: 300 };
function fixture(items = flights, indent = '\t') {
  let index = 0;
  const line = (depth, value) => `${indent.repeat(depth)}${index++} ${value}`;
  const lines = ['Browser tab: 2, Title: "BlazeDemo - reserve", URL: "https://blazedemo.com/reserve.php".',
    line(0, 'AXWebArea BlazeDemo - reserve'), line(1, 'heading Flights from Boston to London:, Value: 3'),
    line(2, 'text Flights from Boston to London:'), line(1, 'table')];
  function row(values, header = false) {
    lines.push(line(2, 'row'));
    for (const [i, value] of values.entries()) {
      lines.push(line(3, 'cell'), line(4, `${i === 0 && !header ? 'button' : 'text'} ${value}`));
    }
  }
  row(['Choose', 'Flight #', 'Airline', 'Departs: Boston', 'Arrives: London', 'Price'], true);
  for (const flight of items) row(['Choose This Flight', flight.flightNumber, flight.airline,
    flight.departure, flight.arrival, `$${flight.price.toFixed(2)}`]);
  return lines.join('\n');
}
const decision = (flightNumber, confidence = 0.99) => ({ confidence, action: { op: 'report', flightNumber } });

test('all five real demo flight rows parse with tabs or spaces and preserve source order', () => {
  for (const indent of ['\t', '  ', '    ']) assert.deepEqual(parseFlights(fixture(flights, indent), route), flights);
});

test('strict constraints yield no match at 300 and flight 12 at 800', () => {
  assert.deepEqual(eligibleFlights(flights, constraints), []);
  assert.deepEqual(eligibleFlights(flights, { ...constraints, maxPrice: 800 }).map(f => f.flightNumber), ['12']);
  assert.equal(verifyFlightReport(flights, constraints, decision(null)).accepted, true);
  assert.equal(verifyFlightReport(flights, constraints, decision('9696')).accepted, false);
  assert.equal(verifyFlightReport(flights, { ...constraints, maxPrice: 800 }, decision('12')).accepted, true);
  assert.equal(verifyFlightReport(flights, { ...constraints, maxPrice: 800 }, decision(null)).accepted, false);
});

test('all observed candidates plus no-match remain available; empty or invalid pools fail locally', () => {
  const actions = flightReportActions(flights);
  assert.equal(actions.length, 6);
  assert.deepEqual(actions.map(a => a.flightNumber), ['43', '234', '9696', '12', '4346', null]);
  assert.throws(() => flightReportActions([]), /Invalid or incomplete/);
  assert.throws(() => flightReportActions([{ ...flights[0], price: NaN }]), /Invalid or incomplete/);
});

test('noon, midnight, and exact inclusive time and budget boundaries are correct', () => {
  const edge = [
    { ...flights[0], flightNumber: '1', departure: '12:00 AM', arrival: '12:00 PM', price: 300 },
    { ...flights[0], flightNumber: '2', departure: '8:00 AM', arrival: '6:00 PM', price: 300 },
    { ...flights[0], flightNumber: '3', departure: '12:00 PM', arrival: '6:00 PM', price: 300 },
  ];
  assert.deepEqual(eligibleFlights(edge, constraints).map(f => f.flightNumber), ['2', '3']);
  assert.deepEqual(eligibleFlights(edge, { departureAfter: '00:00', arrivalBefore: '12:00', maxPrice: 300 }).map(f => f.flightNumber), ['1']);
});

test('missing or malformed data rows, headers, route and currencies fail instead of disappearing', () => {
  const original = fixture();
  const variants = [
    fixture([]), original.replace('Price', 'Cost'), original.replace('Departs: Boston', 'Departs: Paris'),
    original.replace('heading Flights from Boston to London:', 'heading Flights from Paris to London:'),
    original.replace('text 43\n', 'text 234\n'), original.replace('text 1:43 AM', 'text 13:43 AM'),
    original.replace('text 1:43 AM', 'text 1:60 AM'), original.replace('text $472.56', 'text EUR 472.56'),
    original.replace('text $472.56', 'text $472'), original.replace('button Choose This Flight', 'button Book now'),
    original.replace(/^\t{3}\d+ cell\n\t{4}\d+ text 43\n/m, ''),
    original.replace(/^(\t{2}\d+ row)$/m, '$1\n\t\t\t900 cell\n\t\t\t\t901 text extra'),
    original.replace('text $472.56', 'text $472.56\n\t\t\t\t900 text extra'),
  ];
  for (const state of variants) assert.throws(() => parseFlights(state, route), /Invalid or incomplete/);
});

test('flight-shaped text outside the table is not accepted as evidence', () => {
  const fake = '0 AXWebArea Fake\n  1 heading Flights from Boston to London:, Value: 3\n    2 text Flights from Boston to London:\n  3 text 43 Virgin America 1:43 AM 9:45 PM $472.56';
  assert.throws(() => parseFlights(fake, route), /Invalid or incomplete/);
  assert.deepEqual(parseFlights(`${fixture()}\n  900 row\n    901 text fake flight`, route), flights);
});

test('invalid constraints, uncertain reports, hallucinated flights and nonminimum options cannot pass', () => {
  for (const patch of [{ departureAfter: '24:00' }, { arrivalBefore: '18:60' }, { maxPrice: -1 }, { maxPrice: NaN }]) {
    assert.throws(() => eligibleFlights(flights, { ...constraints, ...patch }), /Invalid or incomplete/);
  }
  for (const d of [decision(null, 0.64), decision(null, NaN), decision(null, 1.1), { confidence: 1, action: {} }, null]) {
    assert.equal(verifyFlightReport(flights, constraints, d).accepted, false);
  }
  const loose = { departureAfter: '00:00', arrivalBefore: '23:59', maxPrice: 1000 };
  assert.equal(verifyFlightReport(flights, loose, decision('12')).accepted, false);
  assert.equal(verifyFlightReport(flights, loose, decision('99999')).accepted, false);
  assert.equal(verifyFlightReport(flights, loose, decision('9696')).accepted, true);
});

test('equal-priced qualifying minima are all accepted without reordering candidates', () => {
  const tied = [{ ...flights[3], flightNumber: '1', price: 300 }, { ...flights[3], flightNumber: '2', price: 300 }];
  for (const f of tied) assert.equal(verifyFlightReport(tied, constraints, decision(f.flightNumber)).accepted, true);
});
