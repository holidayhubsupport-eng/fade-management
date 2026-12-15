const fs = require('node:fs');
const path = require('node:path');

const lockPath = path.join(__dirname, '..', '.fade-interactive-bot.lock');
const startupGracePeriodMs = 10_000;

function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

function acquireInstanceLock() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    let descriptor;
    let created = false;
    try {
      descriptor = fs.openSync(lockPath, 'wx');
      created = true;
      fs.writeFileSync(descriptor, JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString()
      }));
      fs.closeSync(descriptor);
      descriptor = undefined;

      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          if (lock.pid === process.pid) fs.unlinkSync(lockPath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      };
    } catch (error) {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      if (created) {
        try {
          fs.unlinkSync(lockPath);
        } catch (unlinkError) {
          if (unlinkError.code !== 'ENOENT') throw unlinkError;
        }
      }
      if (error.code !== 'EEXIST') throw error;

      let contents;
      let stats;
      try {
        contents = fs.readFileSync(lockPath, 'utf8');
        stats = fs.statSync(lockPath);
      } catch (readError) {
        if (readError.code === 'ENOENT') continue;
        throw readError;
      }

      let lock;
      try {
        lock = JSON.parse(contents);
      } catch {
        lock = null;
      }
      if (Number.isInteger(lock?.pid) && lock.pid > 0) {
        if (isProcessRunning(lock.pid)) {
          throw new Error(`Another bot instance is already running (PID ${lock.pid}).`);
        }
      } else if (Date.now() - stats.mtimeMs < startupGracePeriodMs) {
        throw new Error('Another bot instance is starting. Try again in a few seconds.');
      }

      try {
        fs.unlinkSync(lockPath);
      } catch (unlinkError) {
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      }
    }
  }

  throw new Error('Could not acquire the bot instance lock. Try starting the bot again.');
}

module.exports = { acquireInstanceLock };
