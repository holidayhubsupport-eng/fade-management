const fs = require('node:fs/promises');
const path = require('node:path');

const dataDirectory = path.join(__dirname, '..', 'data');
const statePath = path.join(dataDirectory, 'giveaways.json');
let writeQueue = Promise.resolve();

function emptyState() {
  return { nextNumber: 1, giveaways: {} };
}

function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state) ||
      !Number.isSafeInteger(state.nextNumber) || state.nextNumber < 1 ||
      !state.giveaways || typeof state.giveaways !== 'object' || Array.isArray(state.giveaways)) {
    throw new Error('The giveaway state file is invalid.');
  }

  for (const [id, giveaway] of Object.entries(state.giveaways)) {
    if (!giveaway || typeof giveaway !== 'object' || Array.isArray(giveaway) ||
        giveaway.id !== id ||
        !['creating', 'active', 'ended', 'cancelled'].includes(giveaway.status) ||
        typeof giveaway.guildId !== 'string' ||
        typeof giveaway.channelId !== 'string' ||
        (giveaway.messageId !== null && typeof giveaway.messageId !== 'string') ||
        typeof giveaway.hostId !== 'string' ||
        typeof giveaway.prize !== 'string' ||
        typeof giveaway.description !== 'string' ||
        !Number.isSafeInteger(giveaway.endsAt) ||
        !Number.isSafeInteger(giveaway.createdAt) ||
        (giveaway.endedAt !== null && !Number.isSafeInteger(giveaway.endedAt)) ||
        !Number.isInteger(giveaway.winnerCount) || giveaway.winnerCount < 1 ||
        !Array.isArray(giveaway.participants) ||
        giveaway.participants.some((userId) => typeof userId !== 'string') ||
        !Array.isArray(giveaway.winners) ||
        giveaway.winners.some((userId) => typeof userId !== 'string')) {
      throw new Error(`The saved giveaway ${id} is invalid.`);
    }
  }
}

async function readState() {
  try {
    const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
    validateState(state);
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw error;
  }
}

function updateState(update) {
  const operation = writeQueue.then(async () => {
    const nextState = update(await readState());
    validateState(nextState);
    await fs.mkdir(dataDirectory, { recursive: true });
    const temporaryPath = `${statePath}.${process.pid}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryPath, statePath);
    return nextState;
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

async function getState() {
  await writeQueue;
  return readState();
}

async function getGiveaway(id) {
  const state = await getState();
  return state.giveaways[id] || null;
}

async function createGiveaway(details) {
  let created;
  await updateState((state) => {
    const id = `GWY-${String(state.nextNumber).padStart(2, '0')}`;
    created = { ...details, id };
    return {
      nextNumber: state.nextNumber + 1,
      giveaways: { ...state.giveaways, [id]: created }
    };
  });
  return created;
}

async function updateGiveaway(id, update) {
  let updated = null;
  await updateState((state) => {
    const current = state.giveaways[id];
    if (!current) return state;

    const next = update({
      ...current,
      participants: [...current.participants],
      winners: [...current.winners]
    });
    if (!next) return state;
    updated = next;
    return {
      ...state,
      giveaways: { ...state.giveaways, [id]: next }
    };
  });
  return updated;
}

module.exports = {
  createGiveaway,
  getGiveaway,
  getState,
  updateGiveaway
};
