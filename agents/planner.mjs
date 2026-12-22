// planner.mjs - Agent 1 of Night Debt Crew.
// Job: ask SonarCloud for open issues, keep the safe ones in src/,
// and save them as a to-do list in queue.json for the Fixer agent.
// Lines starting with // are comments. Node ignores them.

// "import" borrows ready-made tools. These three read, write and rename files.
// "node:" means they come built into Node, so nothing to install.
import { readFile, writeFile, rename } from 'node:fs/promises';

// "const" makes a named value that never changes.
const SONAR_URL = 'https://sonarcloud.io/api/issues/search';
const PROJECT_KEY = 'vaish-9_validator.js';
const QUEUE_FILE = 'queue.json';
const PAGE_SIZE = 100; // SonarCloud sends issues in pages; 100 per page.

// The only fixes we trust tonight. Each entry is an object: { name: value }.
// parseInt -> Number.parseInt is exactly the same function, so it cannot break.
// We leave out isNaN -> Number.isNaN on purpose: they behave differently.
const SAFE_FIXES = [
  { rule: 'javascript:S7773', messageIncludes: 'Number.parseInt' },
  { rule: 'javascript:S7773', messageIncludes: 'Number.parseFloat' },
];

// A "function" is a reusable recipe. This one prints a line with the time,
// which the hackathon's timestamped log needs.
// replaceAll swaps any line breaks for spaces, so text that came from the
// internet can't fake extra lines in our log (SonarQube rule S5145).
function log(message) {
  const safeMessage = String(message).replaceAll(/[\r\n]+/g, ' ');
  console.log(`[${new Date().toISOString()}] [planner] ${safeMessage}`);
}

// Turns "vaish-9_validator.js:src/lib/isVAT.js" into "src/lib/isVAT.js".
function fileOf(issue) {
  return issue.component.slice(PROJECT_KEY.length + 1);
}

// Returns true if the issue matches one of the SAFE_FIXES entries.
function isSafeFix(issue) {
  return SAFE_FIXES.some(
    (fix) => issue.rule === fix.rule && issue.message.includes(fix.messageIncludes),
  );
}

// Keeps only what the Fixer needs, and marks every new item as "todo".
function toQueueItem(issue) {
  return {
    key: issue.key,
    rule: issue.rule,
    file: fileOf(issue),
    line: issue.line,
    message: issue.message,
    status: 'todo',
  };
}

// "async" means this function waits for slow things (the network).
// "await" is the word that does the waiting.
async function fetchAllIssues() {
  const issues = [];
  let page = 1; // "let" is like const, but the value can change.
  let total = 0;
  do {
    const params = new URLSearchParams({
      componentKeys: PROJECT_KEY,
      resolved: 'false',
      ps: String(PAGE_SIZE),
      p: String(page),
    });
    const response = await fetch(`${SONAR_URL}?${params}`);
    if (!response.ok) {
      throw new Error(`SonarCloud answered ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    issues.push(...data.issues);
    total = data.paging.total;
    log(`Fetched page ${page}: ${issues.length} of ${total} issues`);
    if (data.issues.length === 0) {
      break; // Safety stop, so we never loop forever.
    }
    page += 1;
  } while (issues.length < total);
  return issues;
}

// Reads the old queue, so a restart after a crash keeps finished work.
// If the file does not exist yet (error code ENOENT), start with an empty list.
async function loadExistingQueue() {
  try {
    const text = await readFile(QUEUE_FILE, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

// Keeps every old item as it is, and adds only issues we have not seen.
function mergeQueues(oldQueue, newItems) {
  const knownKeys = new Set(oldQueue.map((item) => item.key));
  const added = newItems.filter((item) => !knownKeys.has(item.key));
  return { queue: [...oldQueue, ...added], addedCount: added.length };
}

// Writes to a temporary file first, then renames it over queue.json.
// If the power dies mid-write, the old queue.json is still whole.
async function saveQueue(queue) {
  const tempFile = `${QUEUE_FILE}.tmp`;
  await writeFile(tempFile, JSON.stringify(queue, null, 2), 'utf8');
  await rename(tempFile, QUEUE_FILE);
}

// ---- The main steps run from here, top to bottom. ----
log('Starting');
const allIssues = await fetchAllIssues();
const srcIssues = allIssues.filter((issue) => fileOf(issue).startsWith('src/'));
const safeIssues = srcIssues.filter((issue) => isSafeFix(issue));
log(`${allIssues.length} open, ${srcIssues.length} in src/, ${safeIssues.length} safe to fix`);

const newItems = safeIssues
  .map((issue) => toQueueItem(issue))
  .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

const oldQueue = await loadExistingQueue();
const { queue, addedCount } = mergeQueues(oldQueue, newItems);
await saveQueue(queue);

const todoCount = queue.filter((item) => item.status === 'todo').length;
log(`Added ${addedCount} new items. Queue has ${queue.length} items, ${todoCount} still todo.`);
log('Done');
