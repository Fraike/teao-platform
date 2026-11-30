import { createInterface } from 'node:readline';

const paths = [
  '/api/production/report', '/api/production/report/records', '/api/products',
  '/api/products/:id', '/api/products/:id/files/:fileId/content', '/api/automation-data',
];
const durations = new Map(paths.map(path => [path, []]));
const collection = [];
let lastStorage = null;
let collectionErrors = 0;

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const event = JSON.parse(line);
    if (event.event === 'api_query' && event.status >= 200 && event.status < 300 && Number.isFinite(event.durationMs)) {
      durations.get(event.path)?.push(event.durationMs);
    }
    if (event.event === 'automation_collection') {
      if (event.success) collection.push(event.durationMs);
      else collectionErrors++;
      const { databaseBytes, walBytes, freeBytes } = event;
      lastStorage = { databaseBytes, walBytes, freeBytes };
    }
  } catch {
    // The API journal also includes startup and diagnostic text.
  }
}

function summarize(samples) {
  samples.sort((a, b) => a - b);
  return { count: samples.length, p95Ms: samples[Math.ceil(samples.length * 0.95) - 1] ?? null };
}

console.log(JSON.stringify({
  requests: Object.fromEntries(paths.map(path => [path, summarize(durations.get(path))])),
  automation: { ...summarize(collection), errors: collectionErrors, lastStorage },
}, null, 2));
