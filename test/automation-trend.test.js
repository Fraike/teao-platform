import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateAutomationTrend, parseAutomationTrendQuery } from '../server/services/automation-trend.ts';

const from = Date.parse('2026-11-28T23:59:50+08:00');
const sample = (time, values) => ({time: time === 0 ? '20261128235950' : '20261129000000', data:JSON.stringify(values)});

test('raw trends cover midnight, use selected fields and preserve zero and null gaps', () => {
  const end = from + 10_000;
  const result = aggregateAutomationTrend([
    sample(0,[10,30,50,0,40,60]), sample(1,[null,35,190,20,45,70]),
  ], {from,to:end,metric:'realtime'});
  assert.equal(result.mode,'raw');
  assert.deepEqual(result.points.map(point => point.stations.map(value => value?.average ?? null)), [[10,null],[null,20]]);
  assert.deepEqual(result.points.map(point=>point.time), [from,end]);
  assert.deepEqual(result.stations.map(({min,max,range})=>[min,max,range]), [[10,10,0],[20,20,0]]);
  const max = aggregateAutomationTrend([sample(1,[null,35,190,20,45,70])], {from,to:end,metric:'max'});
  assert.equal(max.points[0].stations[0].average,190);
});

test('dense trends keep true peaks, empty intervals and a 600-bucket limit', () => {
  const start = Date.parse('2026-11-28T00:00:00+08:00');
  const rows = Array.from({length:12000},(_, index) => {
    const seconds = Math.floor(index/60).toString().padStart(2,'0');
    const hour = Math.floor(Number(seconds)/60).toString().padStart(2,'0');
    const minute = (Number(seconds)%60).toString().padStart(2,'0');
    const second = (index%60).toString().padStart(2,'0');
    return {time:'20261128'+hour+minute+second,data:JSON.stringify([index===313 ? 9999 : 1250,null,null,0,null,null])};
  });
  const result=aggregateAutomationTrend(rows,{from:start,to:start+86400000,metric:'realtime'});
  assert.equal(result.mode,'bucket');
  assert.ok(result.points.length<=600);
  assert.equal(result.stations[0].max,9999);
  assert.equal(result.stations[0].range,8749);
  assert.ok(result.points.some(point=>point.stations[0]?.max===9999));
  assert.ok(result.points.some(point=>point.stations[0]===null));
  assert.ok(result.points.every(point=>point.stations[1]===null));
});

test('trend range rejects oversized, reversed, fractional or invalid requests', () => {
  assert.ok(parseAutomationTrendQuery(String(from),String(from+7*86400000),'average'));
  assert.equal(parseAutomationTrendQuery(String(from),String(from+7*86400000+1),'max'),null);
  assert.equal(parseAutomationTrendQuery(String(from+1),String(from),'max'),null);
  assert.equal(parseAutomationTrendQuery(from+'.1',String(from+1000),'max'),null);
  assert.equal(parseAutomationTrendQuery(String(from),String(from+1000),'unknown'),null);
});

test('clean view omits isolated spikes without suppressing a sustained change or altering the raw view', () => {
  const start = Date.parse('2026-11-28T00:00:00+08:00');
  const data = [100,101,1,100,101,125,125,125,125];
  const rows = data.map((value,index)=>({time:'202611280000'+String(index*5).padStart(2,'0'),data:JSON.stringify([value])}));
  const range={from:start,to:start+60_000,metric:'realtime'};
  const trend=aggregateAutomationTrend(rows,{...range,view:'smooth'});
  assert.equal(trend.filtered[0],1);
  assert.deepEqual(trend.outliers,[{station:0,time:start+10000,value:1}]);
  assert.equal(trend.points[2].stations[0],null);
  assert.equal(trend.stations[0].min,100);
  assert.equal(trend.stations[0].max,125);
  assert.equal(aggregateAutomationTrend(rows,range).stations[0].min,1);
});

test('clean view keeps the middle reading when a bucket also contains a lower sample', () => {
  const begin = Date.parse('2026-11-28T00:00:00+08:00');
  const rows = Array.from({length:900},(_,i)=>({time:'2026112800'+String(Math.floor(i/60)).padStart(2,'0')+String(i%60).padStart(2,'0'),
    data:JSON.stringify([i<2 ? 100 : 800])}));
  const trend=aggregateAutomationTrend(rows,{from:begin,to:begin+3_600_000,metric:'realtime',view:'smooth'});
  assert.equal(trend.mode,'bucket');
  assert.equal(trend.points[0].stations[0].median,800);
  assert.equal(trend.points[0].stations[0].min,100);
});


test('compact time axis only spans active readings and marks gaps', async () => {
  const { compactTrendAxis } = await import('../src/lib/automationTrendAxis.ts');
  const segment = [[0,60_000],[8*3_600_000,8*3_600_000+60_000]];
  const axis = compactTrendAxis(segment);
  assert.equal(axis.breaks.length,1);
  assert.equal(axis.position(0),0);
  assert.equal(axis.position(8*3_600_000+60_000),1);
  assert.ok(axis.position(8*3_600_000) - axis.position(60_000) < 0.1);
  assert.equal(compactTrendAxis([[0,0],[20_000,20_000]]).breaks.length,0);
  assert.equal(compactTrendAxis([[0,0],[20_000,20_000]],[5_000,15_000]).breaks.length,1);
});

test('a steep isolated dip is marked even when nearby maximum readings vary normally', () => {
  const times = ['105100','105116','105149','105205','105221'];
  const values = [819,876,113,824,872];
  const rows = times.map((time, index) => ({time:'20261130'+time, data:JSON.stringify([null,null,values[index]])}));
  const from = Date.parse('2026-11-30T10:51:00+08:00');
  const to = Date.parse('2026-11-30T10:52:21+08:00');
  const query = {from,to,metric:'max'};
  const trend = aggregateAutomationTrend(rows,{...query,view:'smooth'});
  assert.deepEqual(trend.outliers,[{station:0,time:from+49000,value:113}]);
  assert.equal(trend.points[2].stations[0],null);
  assert.equal(trend.stations[0].min,819);
  assert.equal(aggregateAutomationTrend(rows,query).stations[0].min,113);
});

test('isolated dips separated by a normal reading are both marked', () => {
  const values = [891,860,88,830,135,869];
  const times = ['112046','112118','112135','112159','112240','112304'];
  const rows = times.map((time,index)=>({time:'20261130'+time,data:JSON.stringify([null,null,values[index]])}));
  const trend = aggregateAutomationTrend(rows,{
    from:Date.parse('2026-11-30T11:20:46+08:00'),to:Date.parse('2026-11-30T11:23:04+08:00'),
    metric:'max',view:'smooth',
  });
  assert.deepEqual(trend.outliers.map(point=>point.value),[88,135]);
  assert.equal(trend.stations[0].min,830);
});

test('deep average dips are marked across a short delay or uneven neighboring readings', () => {
  const samples = [
    ['110448',868], ['110545',841], ['110601',3], ['110714',862], ['110730',869],
    ['111142',883], ['111158',750], ['111231',140], ['111247',907], ['111303',732], ['111319',866],
  ];
  const rows = samples.map(([time,value])=>({time:'20261130'+time,data:JSON.stringify([null,value])}));
  const query={from:Date.parse('2026-11-30T11:04:48+08:00'),to:Date.parse('2026-11-30T11:13:19+08:00'),metric:'average'};
  const trend=aggregateAutomationTrend(rows,{...query,view:'smooth'});
  assert.deepEqual(trend.outliers.map(point=>point.value),[3,140]);
  assert.equal(aggregateAutomationTrend(rows,query).stations[0].min,3);

  const sustained = rows.map(row => row.time === '20261130110714' ? {...row,data:'[null,150]'} : row);
  const result=aggregateAutomationTrend(sustained,{...query,view:'smooth'});
  assert.ok(result.points.some(point=>point.stations[0]?.min===3));
  assert.ok(result.points.some(point=>point.stations[0]?.min===150));
});

test('a brief paired average collapse is marked when the same samples retain normal peaks', () => {
  const input = [
    ['113030',[881,881,882]], ['113055',[703,1,859]],
    ['113240',[595,228,836]], ['113313',[867,867,867]],
  ];
  const rows = input.map(([time,values])=>({time:'20261130'+time,data:JSON.stringify(values)}));
  const query={from:Date.parse('2026-11-30T11:30:30+08:00'),to:Date.parse('2026-11-30T11:33:13+08:00'),metric:'average'};
  const trend=aggregateAutomationTrend(rows,{...query,view:'smooth'});
  assert.deepEqual(trend.outliers.map(point=>point.value),[1,228]);
  assert.equal(trend.stations[0].min,867);
  assert.equal(aggregateAutomationTrend(rows,query).stations[0].min,1);
  const sustained = [...rows.slice(0,2), {time:'20261130113130',data:'[700,150,850]'}, ...rows.slice(2)];
  const result = aggregateAutomationTrend(sustained,{...query,view:'smooth'});
  assert.equal(result.stations[0].min,1);
});
