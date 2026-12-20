// Load the optional writer inside the guarded hook. A missing dependency or
// unwritable destination must never change Jest's own verdict.
module.exports = class GateJUnit {
  constructor(config) {
    this.config = config;
  }

  onRunComplete(contexts, results) {
    // jest-junit gives environment options precedence over reporter options.
    // Isolate just its settings for this synchronous call, including the
    // output path, identity templates and console-output switches.
    const inherited = Object.entries(process.env).filter(([key]) =>
      key.startsWith('JEST_JUNIT_') || key === 'JEST_SUITE_NAME' || key === 'JEST_USE_PATH_FOR_SUITE_NAME');
    try {
      for (const [key] of inherited) delete process.env[key];
      const JUnit = require('jest-junit');
      // A live groups lane launches two separate Jest processes.
      const output = process.env.BOGA_JEST_REPORT;
      const outputFile = output.endsWith('.*.xml')
        ? output.slice(0, -5) + require('node:crypto').randomUUID() + '.xml'
        : output;
      new JUnit(this.config, {
        outputFile,
        suiteNameTemplate: '{filepath}',
        titleTemplate: '{classname} {title}',
      }).onRunComplete(contexts, results);
    } catch {
      console.warn('[boga] optional Jest JUnit unavailable');
    } finally {
      for (const [key, value] of inherited) process.env[key] = value;
    }
  }
};
