import { sameDay } from '../../../apps/home-web/src/CalendarMonth';

const start = Date.parse('2024-03-10T08:00:00Z');
const end = Date.parse('2024-03-11T07:00:00Z');
const items = [start - 1, start, end - 1, end].map(ms => new Date(ms));
console.log(JSON.stringify([9, 10, 11].map(day =>
  items.filter(at => sameDay(at, new Date(2024, 2, day, 12))).length)));
