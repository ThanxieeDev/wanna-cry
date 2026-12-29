'use strict';

// Backwards-compatible entry points backed by the multi-session manager.
const manager = require('./session-manager');
module.exports = {
  startBot: manager.restoreSessions,
  stopBot: manager.stopAllSessions,
  status: manager.sessionSummary,
  startPairing: manager.startPairing,
  listSessions: manager.listSessions
};
