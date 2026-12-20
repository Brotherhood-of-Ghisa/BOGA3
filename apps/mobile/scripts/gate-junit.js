// Load the optional writer inside the guarded hook. A missing dependency or
// unwritable destination must never change Jest's own verdict.
module.exports = class GateJUnit {
  constructor(config) {
    this.config = config;
  }

  onRunComplete(contexts, results) {
    try {
      const JUnit = require('jest-junit');
      new JUnit(this.config, {
        outputFile: process.env.BOGA_JEST_REPORT,
        suiteNameTemplate: '{filepath}',
        titleTemplate: '{classname} {title}',
      }).onRunComplete(contexts, results);
    } catch {
      console.warn('[boga] optional Jest JUnit unavailable');
    }
  }
};
