const fs = require('node:fs/promises');
const path = require('node:path');

const dataDirectory = path.join(__dirname, '..', 'data');
const warningsPath = path.join(dataDirectory, 'warnings.json');
const actionCountsKey = '_moderationActionCounts';
let writeQueue = Promise.resolve();

async function readWarnings() {
  try {
    const contents = await fs.readFile(warningsPath, 'utf8');
    const warnings = JSON.parse(contents);
    if (!warnings || typeof warnings !== 'object' || Array.isArray(warnings)) {
      throw new Error('The warnings data file must contain a JSON object.');
    }
    return warnings;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function updateWarnings(update) {
  const operation = writeQueue.then(async () => {
    const warnings = await readWarnings();
    const result = update(warnings);
    await fs.mkdir(dataDirectory, { recursive: true });
    const temporaryPath = `${warningsPath}.${process.pid}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(warnings, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryPath, warningsPath);
    return result;
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

function incrementActionCount(data, guildId) {
  const counts = data[actionCountsKey] ?? {};
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    throw new Error('The moderation action counts in the data file are invalid.');
  }
  const currentCount = counts[guildId] ?? 0;
  if (!Number.isSafeInteger(currentCount) || currentCount < 0) {
    throw new Error(`The moderation action count for guild ${guildId} is invalid.`);
  }
  const nextCount = currentCount + 1;
  if (!Number.isSafeInteger(nextCount)) {
    throw new Error(`The moderation action count for guild ${guildId} is too large.`);
  }
  counts[guildId] = nextCount;
  data[actionCountsKey] = counts;
  return nextCount;
}

async function addWarning(guildId, userId, warning) {
  return updateWarnings((data) => {
    const key = `${guildId}:${userId}`;
    data[key] = data[key] || [];
    data[key].push(warning);
    return {
      warningCount: data[key].length,
      actionCount: incrementActionCount(data, guildId)
    };
  });
}

async function incrementModerationActions(guildId) {
  return updateWarnings((data) => incrementActionCount(data, guildId));
}

async function getWarnings(guildId, userId) {
  await writeQueue;
  const data = await readWarnings();
  return data[`${guildId}:${userId}`] || [];
}

async function clearWarnings(guildId, userId) {
  await updateWarnings((data) => {
    delete data[`${guildId}:${userId}`];
  });
}

module.exports = { addWarning, incrementModerationActions, getWarnings, clearWarnings };
