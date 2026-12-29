import {test} from 'vitest';
import assert from 'node:assert/strict';
import {taskBoardDate, endOfDay} from '../../server/providers/crm/zone-time.ts';
const zone='Europe/Berlin';
test('unambiguous board date buckets use date-only business deadlines',()=>{
  const now=new Date('2026-12-24T20:55:00Z'); // Thursday, local evening
  assert.equal(taskBoardDate('today',zone,now),'2026-12-24T22:59:59.999Z');
  assert.equal(taskBoardDate('tomorrow',zone,now),'2026-12-25T22:59:59.999Z');
  assert.equal(taskBoardDate('thisWeek',zone,now),'2026-12-26T22:59:59.999Z');
  assert.equal(taskBoardDate('noTime',zone,now),null);
  for(const group of ['later','overdue','closed']) assert.equal(taskBoardDate(group,zone,now),undefined);
});
test('local dates are correct across DST, year change and weekend',()=>{
  assert.equal(taskBoardDate('tomorrow',zone,new Date('2026-03-28T12:00Z')),'2026-03-29T21:59:59.999Z');
  assert.equal(taskBoardDate('tomorrow',zone,new Date('2026-12-31T12:00Z')),'2027-01-01T22:59:59.999Z');
  assert.equal(taskBoardDate('thisWeek',zone,new Date('2026-12-26T12:00Z')),undefined);
  assert.equal(taskBoardDate('today','Pacific/Auckland',new Date('2026-12-24T15:00Z')),'2026-12-25T10:59:59.999Z');
  const due=taskBoardDate('today',zone,new Date('2026-12-24T22:55Z'));
  assert.equal(endOfDay(new Date(due),zone).toISOString(),due);
});
