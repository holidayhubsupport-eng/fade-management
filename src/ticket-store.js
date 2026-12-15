const fs = require('node:fs/promises');
const path = require('node:path');

const dataDirectory = path.join(__dirname, '..', 'data');
const statePath = path.join(dataDirectory, 'tickets.json');
let writeQueue = Promise.resolve();

async function readState() {
  try {
    const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        (state.panelMessageId !== null && typeof state.panelMessageId !== 'string') ||
        !state.tickets || typeof state.tickets !== 'object' || Array.isArray(state.tickets)) {
      throw new Error('The ticket state file is invalid.');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return { panelMessageId: null, tickets: {} };
    throw error;
  }
}

function updateState(update) {
  const operation = writeQueue.then(async () => {
    const nextState = update(await readState());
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

function setPanelMessageId(messageId) {
  return updateState((state) => ({ ...state, panelMessageId: messageId }));
}

function addTicket(channelId, ticket) {
  return updateState((state) => ({
    ...state,
    tickets: { ...state.tickets, [channelId]: ticket }
  }));
}

function getTicket(channelId) {
  return getState().then((state) => state.tickets[channelId] || null);
}

function removeTicket(channelId) {
  return updateState((state) => {
    const tickets = { ...state.tickets };
    delete tickets[channelId];
    return { ...state, tickets };
  });
}

function claimTicket(channelId, userId) {
  let claimedByThisRequest = false;
  return updateState((state) => {
    const ticket = state.tickets[channelId];
    if (!ticket || ticket.claimedBy) return state;
    claimedByThisRequest = true;
    return {
      ...state,
      tickets: {
        ...state.tickets,
        [channelId]: {
          ...ticket,
          claimedBy: userId,
          claimedAt: new Date().toISOString()
        }
      }
    };
  }).then((state) => ({
    claimed: claimedByThisRequest,
    ticket: state.tickets[channelId] || null
  }));
}

function releaseTicketClaim(channelId, userId) {
  return updateState((state) => {
    const ticket = state.tickets[channelId];
    if (!ticket || ticket.claimedBy !== userId) return state;
    const unclaimedTicket = { ...ticket };
    delete unclaimedTicket.claimedBy;
    delete unclaimedTicket.claimedAt;
    return {
      ...state,
      tickets: { ...state.tickets, [channelId]: unclaimedTicket }
    };
  });
}

module.exports = {
  addTicket,
  claimTicket,
  getState,
  getTicket,
  releaseTicketClaim,
  removeTicket,
  setPanelMessageId
};
